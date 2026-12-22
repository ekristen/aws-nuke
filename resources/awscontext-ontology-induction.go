package resources

import (
	"context"
	"fmt"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awscontext "github.com/aws/aws-sdk-go-v2/service/context"
	awscontexttypes "github.com/aws/aws-sdk-go-v2/service/context/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AWSContextOntologyInductionResource = "AWSContextOntologyInduction"

func init() {
	registry.Register(&registry.Registration{
		Name:     AWSContextOntologyInductionResource,
		Scope:    nuke.Account,
		Resource: &AWSContextOntologyInduction{},
		Lister:   &AWSContextOntologyInductionLister{},
	})
}

type AWSContextOntologyInductionLister struct {
	AWSContext
	svc AWSContextAPI
}

func (l *AWSContextOntologyInductionLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = awscontext.NewFromConfig(*opts.Config)
	}

	paginator := awscontext.NewListOntologyInductionsPaginator(svc, &awscontext.ListOntologyInductionsInput{
		MaxResults: aws.Int32(awsContextMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range resp.Items {
			item := &resp.Items[i]
			resources = append(resources, &AWSContextOntologyInduction{
				svc:          svc,
				ID:           item.Id,
				ARN:          item.Arn,
				Status:       item.Status,
				OntologyName: item.OntologyName,
				OntologyID:   item.OntologyId,
				CreatedAt:    item.CreatedAt,
				UpdatedAt:    item.UpdatedAt,
				Tags:         awsContextTags(ctx, svc, opts.Logger, item.Arn),
			})
		}
	}

	return resources, nil
}

type AWSContextOntologyInduction struct {
	svc AWSContextAPI

	ID           *string                                 `description:"The ID of the ontology induction" libnuke:"uniqueKey"`
	ARN          *string                                 `description:"The ARN of the ontology induction"`
	Status       awscontexttypes.OntologyInductionStatus `description:"The status of the ontology induction when it was listed"`
	OntologyName *string                                 `description:"The name the induction gives the ontology it creates"`
	OntologyID   *string                                 `description:"The ID of the ontology the induction created, once it is a draft"`
	CreatedAt    *time.Time                              `description:"The time that the ontology induction was created"`
	UpdatedAt    *time.Time                              `description:"The time that the ontology induction was last updated"`
	Tags         map[string]string                       `description:"The tags associated with the ontology induction"`

	// deleteAttempts counts the deletes AWS Context accepted in this run.
	deleteAttempts int
	// waitChecks counts the HandleWait checks since the last delete was accepted.
	waitChecks int
	// canceled reports whether AWS Context accepted a cancel of the induction in this run.
	canceled bool
	// holds counts the times Remove held in this run.
	holds int
	// held reports whether the last Remove held.
	held bool
	// removeErr is the error of the last Remove, unless it succeeded or holds. HandleWait reports it.
	removeErr error
}

func (r *AWSContextOntologyInduction) Remove(ctx context.Context) error {
	err := r.remove(ctx)
	r.removeErr = awsContextRemoveFailure(err)
	r.held = awsContextIsHold(err)

	return err
}

func (r *AWSContextOntologyInduction) remove(ctx context.Context) error {
	if r.deleteAttempts >= awsContextMaxDeleteAttempts {
		return fmt.Errorf("ontology induction deletion did not complete after %d attempts", r.deleteAttempts)
	}

	// A running induction can't be deleted, so it is canceled first. Canceling also keeps it from creating
	// a draft ontology after the ontologies are deleted.
	if r.Status == awscontexttypes.OntologyInductionStatusInducing && !r.canceled {
		_, err := r.svc.CancelOntologyInduction(ctx, &awscontext.CancelOntologyInductionInput{
			OntologyInductionId: r.ID,
		})
		switch {
		case err == nil:
			r.canceled = true
		case awsContextIsNotFound(err):
			return nil
		case !awsContextIsConflict(err):
			return err
		}

		// A conflict means the induction has finished since it was listed, as DRAFT or FAILED, so it is
		// deleted as it is.
	}

	_, err := r.svc.DeleteOntologyInduction(ctx, &awscontext.DeleteOntologyInductionInput{
		OntologyInductionId: r.ID,
	})
	if err == nil {
		r.deleteAttempts++
		r.waitChecks = 0
		return nil
	}
	if awsContextIsNotFound(err) {
		return nil
	}

	// After an accepted cancel, a conflict means the induction is still stopping. That ends on its own, so it
	// is safe to hold, but only so many times. A DRAFT induction can't be deleted while its ontology is a
	// draft: deleting that ontology (AWSContextOntology) deletes both, so that conflict is returned as is to
	// be retried, like any other error.
	if !r.canceled || !awsContextIsConflict(err) {
		return err
	}
	if r.holds >= awsContextMaxWaitChecks {
		return fmt.Errorf("ontology induction deletion still conflicts after %d holds: %w", r.holds, err)
	}

	r.holds++

	return liberrors.ErrHoldResource("waiting for the canceled ontology induction to stop")
}

// HandleWait reports the error of a failed Remove, so the item stays failed and the delete is retried. For a
// Remove that holds it returns nil, which keeps the item on hold while the induction is listed, because an
// error would mark it failed. After an accepted delete it returns nil, and libnuke finishes the item once the
// induction is no longer listed. One that is still listed after awsContextMaxWaitChecks checks fails, so the
// delete is started again, up to awsContextMaxDeleteAttempts times.
func (r *AWSContextOntologyInduction) HandleWait(_ context.Context) error {
	switch {
	case r.removeErr != nil:
		return r.removeErr
	case r.held:
		return nil
	}

	r.waitChecks++

	return awsContextListedError(r.waitChecks, nil, "ontology induction")
}

func (r *AWSContextOntologyInduction) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AWSContextOntologyInduction) String() string {
	return aws.ToString(r.ID)
}
