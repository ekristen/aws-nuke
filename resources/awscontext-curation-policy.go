package resources

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awscontext "github.com/aws/aws-sdk-go-v2/service/context"
	awscontexttypes "github.com/aws/aws-sdk-go-v2/service/context/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AWSContextCurationPolicyResource = "AWSContextCurationPolicy"

// awsContextDefaultCurationPolicyID is the ID of the default curation policy that AWS Context creates in the
// account along with its first agent context. It can't be deleted.
const awsContextDefaultCurationPolicyID = "system-default-curation-policy"

// awsContextSystemCurationPolicyPrefix starts the ID of the default curation policy. Users can't choose the ID
// of a policy they create, AWS Context generates it, so any other policy with this prefix is taken to be
// created by AWS too. The ID pattern doesn't reserve the prefix, so a user policy that has it by chance is
// kept rather than deleted.
const awsContextSystemCurationPolicyPrefix = "system-"

func init() {
	registry.Register(&registry.Registration{
		Name:     AWSContextCurationPolicyResource,
		Scope:    nuke.Account,
		Resource: &AWSContextCurationPolicy{},
		Lister:   &AWSContextCurationPolicyLister{},
		// A curation policy can't be deleted while an agent context is associated with it.
		DependsOn: []string{
			AWSContextAgentContextResource,
		},
	})
}

type AWSContextCurationPolicyLister struct {
	AWSContext
	svc AWSContextAPI
}

func (l *AWSContextCurationPolicyLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = awscontext.NewFromConfig(*opts.Config)
	}

	paginator := awscontext.NewListCurationPoliciesPaginator(svc, &awscontext.ListCurationPoliciesInput{
		MaxResults: aws.Int32(awsContextMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range resp.Items {
			item := &resp.Items[i]
			resources = append(resources, &AWSContextCurationPolicy{
				svc:                    svc,
				ID:                     item.Id,
				ARN:                    item.Arn,
				Name:                   item.Name,
				Status:                 item.Status,
				CreatedAt:              item.CreatedAt,
				UpdatedAt:              item.UpdatedAt,
				LastPublishedVersion:   item.LastPublishedVersion,
				AutoRejectAfterSeconds: item.AutoRejectAfterSeconds,
				Tags:                   awsContextTags(ctx, svc, opts.Logger, item.Arn),
			})
		}
	}

	return resources, nil
}

type AWSContextCurationPolicy struct {
	svc AWSContextAPI

	ID                     *string                              `description:"The ID of the curation policy" libnuke:"uniqueKey"`
	ARN                    *string                              `description:"The ARN of the curation policy"`
	Name                   *string                              `description:"The name of the curation policy"`
	Status                 awscontexttypes.CurationPolicyStatus `description:"The status of the curation policy (DRAFT or ACTIVE)"`
	CreatedAt              *time.Time                           `description:"The time that the curation policy was created"`
	UpdatedAt              *time.Time                           `description:"The time that the curation policy was last updated"`
	LastPublishedVersion   *string                              `description:"The newest published version of the curation policy"`
	AutoRejectAfterSeconds *int64                               `description:"The seconds until a held proposal is rejected automatically"`
	Tags                   map[string]string                    `description:"The tags associated with the curation policy"`
}

// Filter skips the default curation policy that AWS Context creates, which can't be deleted, and policies that
// are already deleted. ListCurationPolicies doesn't return deleted policies, only GetCurationPolicy does, so
// the status check only guards against that changing.
func (r *AWSContextCurationPolicy) Filter() error {
	id := aws.ToString(r.ID)
	if id == awsContextDefaultCurationPolicyID || strings.HasPrefix(id, awsContextSystemCurationPolicyPrefix) {
		return errors.New("cannot delete AWS-created default curation policy")
	}

	if r.Status == awscontexttypes.CurationPolicyStatusDeleted {
		return errors.New("already deleted")
	}

	return nil
}

// Remove deletes the curation policy. The delete is synchronous: ListCurationPolicies no longer returns the
// policy afterwards, so libnuke finishes the item when it lists the policies again, and there is nothing to
// wait for. Deleting a policy that is already deleted succeeds.
func (r *AWSContextCurationPolicy) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteCurationPolicy(ctx, &awscontext.DeleteCurationPolicyInput{
		CurationPolicyId: r.ID,
	})
	if awsContextIsNotFound(err) {
		return nil
	}

	// A conflict while an agent context is still associated with the policy ends only when that agent context is
	// deleted or the policy is disassociated from it, so it is returned as is to be retried, like any other error.
	return err
}

func (r *AWSContextCurationPolicy) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AWSContextCurationPolicy) String() string {
	return awsContextString(r.Name, r.ID)
}
