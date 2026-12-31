package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/continuum"
	continuumtypes "github.com/aws/aws-sdk-go-v2/service/continuum/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const ContinuumTargetDomainResource = "ContinuumTargetDomain"

func init() {
	registry.Register(&registry.Registration{
		Name:     ContinuumTargetDomainResource,
		Scope:    nuke.Account,
		Resource: &ContinuumTargetDomain{},
		Lister:   &ContinuumTargetDomainLister{},
		// Environments and their pentests use target domains. Deleting an environment doesn't delete them.
		DependsOn: []string{
			ContinuumEnvironmentResource,
			ContinuumPentestResource,
		},
	})
}

type ContinuumTargetDomainLister struct {
	Continuum
	svc ContinuumAPI
}

func (l *ContinuumTargetDomainLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = continuum.NewFromConfig(*opts.Config)
	}

	paginator := continuum.NewListTargetDomainsPaginator(svc, &continuum.ListTargetDomainsInput{
		MaxResults: aws.Int32(continuumMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, item := range resp.TargetDomainSummaries {
			resources = append(resources, &ContinuumTargetDomain{
				svc:                svc,
				ID:                 item.TargetDomainId,
				DomainName:         item.DomainName,
				VerificationStatus: item.VerificationStatus,
			})
		}
	}

	return resources, nil
}

// ContinuumTargetDomain is a domain registered with AWS Continuum for penetration testing. It is shared by every
// environment in the account. The list output has no ARN, so its tags aren't read.
type ContinuumTargetDomain struct {
	svc ContinuumAPI

	ID                 *string                           `description:"The ID of the target domain" libnuke:"uniqueKey"`
	DomainName         *string                           `description:"The domain name of the target domain"`
	VerificationStatus continuumtypes.TargetDomainStatus `description:"The verification status of the target domain"`
}

func (r *ContinuumTargetDomain) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteTargetDomain(ctx, &continuum.DeleteTargetDomainInput{
		TargetDomainId: r.ID,
	})
	if continuumIsNotFound(err) {
		return nil
	}

	// Any other error, including a conflict, is returned as is and the delete is retried on the next pass.
	return err
}

func (r *ContinuumTargetDomain) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *ContinuumTargetDomain) String() string {
	return continuumDisplayName(r.DomainName, r.ID)
}
