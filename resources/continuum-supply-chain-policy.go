package resources

import (
	"context"
	"errors"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/continuum"
	continuumtypes "github.com/aws/aws-sdk-go-v2/service/continuum/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const ContinuumSupplyChainPolicyResource = "ContinuumSupplyChainPolicy"

func init() {
	registry.Register(&registry.Registration{
		Name:     ContinuumSupplyChainPolicyResource,
		Scope:    nuke.Account,
		Resource: &ContinuumSupplyChainPolicy{},
		Lister:   &ContinuumSupplyChainPolicyLister{},
	})
}

type ContinuumSupplyChainPolicyLister struct {
	ContinuumSupplyChain
	svc ContinuumAPI
}

// List lists the customer managed supply chain policies. The request asks for those only. If the response still
// has a service-managed policy, such as the malicious-package baseline, it is listed for Filter to skip.
func (l *ContinuumSupplyChainPolicyLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = continuum.NewFromConfig(*opts.Config)
	}

	paginator := continuum.NewListSupplyChainPoliciesPaginator(svc, &continuum.ListSupplyChainPoliciesInput{
		PolicyType: continuumtypes.SupplyChainPolicyTypeCustomerManaged,
		MaxResults: aws.Int32(continuumMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, entry := range resp.Policies {
			switch item := entry.(type) {
			case *continuumtypes.PolicyListEntryMemberPolicy:
				resources = append(resources, &ContinuumSupplyChainPolicy{
					svc:        svc,
					ID:         item.Value.Id,
					ARN:        item.Value.Arn,
					Name:       item.Value.Name,
					PolicyType: item.Value.PolicyType,
					CreatedAt:  item.Value.CreatedAt,
					UpdatedAt:  item.Value.UpdatedAt,
					Tags:       continuumTags(ctx, svc, opts.Logger, item.Value.Arn),
				})
			case *continuumtypes.PolicyListEntryMemberManagedPolicy:
				resources = append(resources, &ContinuumSupplyChainPolicy{
					svc:        svc,
					ID:         item.Value.Id,
					ARN:        item.Value.Arn,
					Name:       item.Value.Name,
					PolicyType: continuumtypes.SupplyChainPolicyTypeServiceManaged,
					ManagedBy:  item.Value.ManagedBy,
				})
			default:
				// A kind of entry this SDK version doesn't know. It can't be deleted without knowing its ID.
				opts.Logger.Warnf("skipping unknown supply chain policy entry of type %T", entry)
			}
		}
	}

	return resources, nil
}

// ContinuumSupplyChainPolicy is an AWS Continuum software supply chain policy. An account has at most one customer
// managed policy per region. Deleting it also deletes its policy exceptions.
type ContinuumSupplyChainPolicy struct {
	svc ContinuumAPI

	ID         *string                              `description:"The ID of the policy" libnuke:"uniqueKey"`
	ARN        *string                              `description:"The ARN of the policy"`
	Name       *string                              `description:"The name of the policy"`
	PolicyType continuumtypes.SupplyChainPolicyType `description:"Who manages the policy (CUSTOMER_MANAGED or SERVICE_MANAGED)"`
	ManagedBy  *string                              `description:"The AWS service that manages the policy, for a service-managed policy"`
	CreatedAt  *time.Time                           `description:"The time that the policy was created"`
	UpdatedAt  *time.Time                           `description:"The time that the policy was last updated"`
	Tags       map[string]string                    `description:"The tags associated with the policy"`
}

// Filter skips service-managed policies, such as the malicious-package baseline, which can't be deleted.
func (r *ContinuumSupplyChainPolicy) Filter() error {
	if r.PolicyType == continuumtypes.SupplyChainPolicyTypeServiceManaged {
		return errors.New("cannot delete service-managed policy")
	}

	return nil
}

func (r *ContinuumSupplyChainPolicy) Remove(ctx context.Context) error {
	// Deleting a policy that doesn't exist succeeds.
	_, err := r.svc.DeleteSupplyChainPolicy(ctx, &continuum.DeleteSupplyChainPolicyInput{
		Id: r.ID,
	})
	if continuumIsNotFound(err) {
		return nil
	}

	// Any other error, including a conflict while the policy is being changed, is returned as is and the
	// delete is retried on the next pass.
	return err
}

func (r *ContinuumSupplyChainPolicy) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *ContinuumSupplyChainPolicy) String() string {
	return continuumDisplayName(r.Name, r.ID)
}
