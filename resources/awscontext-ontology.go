package resources

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/aws/arn"
	awscontext "github.com/aws/aws-sdk-go-v2/service/context"
	awscontexttypes "github.com/aws/aws-sdk-go-v2/service/context/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AWSContextOntologyResource = "AWSContextOntology"

func init() {
	registry.Register(&registry.Registration{
		Name:     AWSContextOntologyResource,
		Scope:    nuke.Account,
		Resource: &AWSContextOntology{},
		Lister:   &AWSContextOntologyLister{},
		// An ontology can't be deleted while an agent context maps it. Running inductions are canceled first,
		// so they don't create new draft ontologies after these are deleted.
		DependsOn: []string{
			AWSContextAgentContextResource,
			AWSContextOntologyInductionResource,
		},
	})
}

type AWSContextOntologyLister struct {
	AWSContext
	svc AWSContextAPI
}

func (l *AWSContextOntologyLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = awscontext.NewFromConfig(*opts.Config)
	}

	paginator := awscontext.NewListOntologiesPaginator(svc, &awscontext.ListOntologiesInput{
		MaxResults: aws.Int32(awsContextMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range resp.Items {
			item := &resp.Items[i]
			resources = append(resources, &AWSContextOntology{
				svc:                 svc,
				ID:                  item.Id,
				ARN:                 item.Arn,
				Name:                item.Name,
				Description:         item.Description,
				Status:              item.Status,
				OntologyInductionID: item.OntologyInductionId,
				PublishedAt:         item.PublishedAt,
				UpdatedAt:           item.UpdatedAt,
				Tags:                awsContextTags(ctx, svc, opts.Logger, item.Arn),
			})
		}
	}

	return resources, nil
}

type AWSContextOntology struct {
	svc AWSContextAPI

	ID                  *string                        `description:"The ID of the ontology" libnuke:"uniqueKey"`
	ARN                 *string                        `description:"The ARN of the ontology"`
	Name                *string                        `description:"The name of the ontology"`
	Description         *string                        `description:"The description of the ontology"`
	Status              awscontexttypes.OntologyStatus `description:"The status of the ontology (DRAFT or PUBLISHED)"`
	OntologyInductionID *string                        `description:"The ID of the ontology induction that created the ontology"`
	PublishedAt         *time.Time                     `description:"The time that the current version of the ontology was published"`
	UpdatedAt           *time.Time                     `description:"The time that the ontology was last updated"`
	Tags                map[string]string              `description:"The tags associated with the ontology"`

	// deleteAttempts counts the deletes AWS Context accepted in this run.
	deleteAttempts int
	// waitChecks counts the HandleWait checks since the last delete was accepted.
	waitChecks int
	// holds counts the times Remove held in this run.
	holds int
	// held reports whether the last Remove held.
	held bool
	// removeErr is the error of the last Remove, unless it succeeded or holds. HandleWait reports it.
	removeErr error
}

// Filter skips AWS managed ontologies, which can't be deleted. ListOntologies only returns ontologies the
// account owns, whose ARN includes the account ID, so this only guards against that changing.
func (r *AWSContextOntology) Filter() error {
	parsed, err := arn.Parse(aws.ToString(r.ARN))
	if err == nil && parsed.AccountID == "" {
		return errors.New("cannot delete AWS managed ontology")
	}

	return nil
}

func (r *AWSContextOntology) Remove(ctx context.Context) error {
	err := r.remove(ctx)
	r.removeErr = awsContextRemoveFailure(err)
	r.held = awsContextIsHold(err)

	return err
}

func (r *AWSContextOntology) remove(ctx context.Context) error {
	if r.deleteAttempts >= awsContextMaxDeleteAttempts {
		return fmt.Errorf("ontology deletion did not complete after %d attempts", r.deleteAttempts)
	}

	// Deleting an ontology is synchronous, and deleting one that is already deleted succeeds. A draft
	// ontology is deleted together with the induction that created it.
	_, err := r.svc.DeleteOntology(ctx, &awscontext.DeleteOntologyInput{
		OntologyId: r.ID,
	})
	if err == nil {
		r.deleteAttempts++
		r.waitChecks = 0
		return nil
	}
	if awsContextIsNotFound(err) {
		return nil
	}

	// A conflict about the ontology itself means a recent change still blocks the delete: an agent context
	// that mapped it was created or updated in the last 5 minutes, or the ontology changed during the call.
	// That ends on its own, so it is safe to hold, but only so many times. Any other error, including a
	// conflict while an agent context still maps the ontology, is returned as is to be retried.
	if !awsContextOntologyChanging(err) {
		return err
	}
	if r.holds >= awsContextMaxWaitChecks {
		return fmt.Errorf("ontology deletion still conflicts after %d holds: %w", r.holds, err)
	}

	r.holds++

	return liberrors.ErrHoldResource("waiting for a recent change to the ontology to settle")
}

// HandleWait reports the error of a failed Remove, so the item stays failed and the delete is retried. For a
// Remove that holds it returns nil, which keeps the item on hold while the ontology is listed, because an
// error would mark it failed. After an accepted delete it returns nil, and libnuke finishes the item once the
// ontology is no longer listed. One that is still listed after awsContextMaxWaitChecks checks fails, so the
// delete is started again, up to awsContextMaxDeleteAttempts times.
func (r *AWSContextOntology) HandleWait(_ context.Context) error {
	switch {
	case r.removeErr != nil:
		return r.removeErr
	case r.held:
		return nil
	}

	r.waitChecks++

	return awsContextListedError(r.waitChecks, nil, "ontology")
}

func (r *AWSContextOntology) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AWSContextOntology) String() string {
	return awsContextString(r.Name, r.ID)
}

// awsContextOntologyChanging reports whether a delete failed because of a recent change to the ontology. AWS
// Context sets the conflict's resource type to ontology for those, and to agent-context, or nothing, while an
// agent context still maps the ontology.
func awsContextOntologyChanging(err error) bool {
	var conflict *awscontexttypes.ConflictException
	return errors.As(err, &conflict) && conflict.ResourceType == awscontexttypes.ResourceTypeOntology
}
