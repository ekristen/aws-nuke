package resources

import (
	"context"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/continuum"
	continuumtypes "github.com/aws/aws-sdk-go-v2/service/continuum/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const ContinuumSupplyChainPolicyExceptionResource = "ContinuumSupplyChainPolicyException"

func init() {
	registry.Register(&registry.Registration{
		Name:     ContinuumSupplyChainPolicyExceptionResource,
		Scope:    nuke.Account,
		Resource: &ContinuumSupplyChainPolicyException{},
		Lister:   &ContinuumSupplyChainPolicyExceptionLister{},
	})
}

type ContinuumSupplyChainPolicyExceptionLister struct {
	ContinuumSupplyChain
	svc ContinuumAPI
}

func (l *ContinuumSupplyChainPolicyExceptionLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = continuum.NewFromConfig(*opts.Config)
	}

	paginator := continuum.NewListSupplyChainPolicyExceptionsPaginator(svc, &continuum.ListSupplyChainPolicyExceptionsInput{
		MaxResults: aws.Int32(continuumMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range resp.Exceptions {
			item := &resp.Exceptions[i]
			resources = append(resources, &ContinuumSupplyChainPolicyException{
				svc:       svc,
				ID:        item.Id,
				ARN:       item.Arn,
				Name:      item.Name,
				PolicyARN: item.PolicyArn,
				Status:    item.Status,
				ExpiresAt: item.ExpiresAt,
				CreatedAt: item.CreatedAt,
				UpdatedAt: item.UpdatedAt,
				Tags:      continuumTags(ctx, svc, opts.Logger, item.Arn),
			})
		}
	}

	return resources, nil
}

// ContinuumSupplyChainPolicyException is an AWS Continuum software supply chain policy exception. It can reference
// a customer managed policy, which deletes it along with the policy, or the service-managed malicious-package
// baseline, which can't be deleted, so it has to be deleted on its own. Expired exceptions are still listed and
// are deleted too.
type ContinuumSupplyChainPolicyException struct {
	svc ContinuumAPI

	ID        *string                        `description:"The ID of the policy exception" libnuke:"uniqueKey"`
	ARN       *string                        `description:"The ARN of the policy exception"`
	Name      *string                        `description:"The name of the policy exception"`
	PolicyARN *string                        `description:"The ARN of the policy that the exception applies to"`
	Status    continuumtypes.ExceptionStatus `description:"The status of the policy exception (ACTIVE or EXPIRED)"`
	ExpiresAt *time.Time                     `description:"The time that the policy exception expires"`
	CreatedAt *time.Time                     `description:"The time that the policy exception was created"`
	UpdatedAt *time.Time                     `description:"The time that the policy exception was last updated"`
	Tags      map[string]string              `description:"The tags associated with the policy exception"`
}

func (r *ContinuumSupplyChainPolicyException) Remove(ctx context.Context) error {
	// Deleting a policy exception that doesn't exist, for example because its policy was deleted, succeeds.
	_, err := r.svc.DeleteSupplyChainPolicyException(ctx, &continuum.DeleteSupplyChainPolicyExceptionInput{
		Id: r.ID,
	})
	if continuumIsNotFound(err) {
		return nil
	}

	// Any other error, including a conflict while the exception is being changed, is returned as is and the
	// delete is retried on the next pass.
	return err
}

func (r *ContinuumSupplyChainPolicyException) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *ContinuumSupplyChainPolicyException) String() string {
	return continuumDisplayName(r.Name, r.ID)
}
