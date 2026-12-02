package resources

import (
	"context"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/customerprofiles"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const CustomerProfilesDomainResource = "CustomerProfilesDomain"

// CustomerProfilesDomainClient is the subset of the Customer Profiles API used by
// CustomerProfilesDomain, so it can be mocked.
type CustomerProfilesDomainClient interface {
	ListDomains(ctx context.Context, params *customerprofiles.ListDomainsInput,
		optFns ...func(*customerprofiles.Options)) (*customerprofiles.ListDomainsOutput, error)
	DeleteDomain(ctx context.Context, params *customerprofiles.DeleteDomainInput,
		optFns ...func(*customerprofiles.Options)) (*customerprofiles.DeleteDomainOutput, error)
}

func init() {
	registry.Register(&registry.Registration{
		Name:     CustomerProfilesDomainResource,
		Scope:    nuke.Account,
		Resource: &CustomerProfilesDomain{},
		Lister:   &CustomerProfilesDomainLister{},
	})
}

type CustomerProfilesDomainLister struct {
	mockSvc CustomerProfilesDomainClient
}

func (l *CustomerProfilesDomainLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)

	var svc CustomerProfilesDomainClient
	if l.mockSvc != nil {
		svc = l.mockSvc
	} else {
		svc = customerprofiles.NewFromConfig(*opts.Config)
	}

	var resources []resource.Resource

	// The SDK does not generate a paginator for ListDomains.
	params := &customerprofiles.ListDomainsInput{
		MaxResults: aws.Int32(100),
	}
	for {
		resp, err := svc.ListDomains(ctx, params)
		if err != nil {
			return nil, err
		}

		for _, domain := range resp.Items {
			resources = append(resources, &CustomerProfilesDomain{
				svc:           svc,
				Name:          domain.DomainName,
				CreatedAt:     domain.CreatedAt,
				LastUpdatedAt: domain.LastUpdatedAt,
				Tags:          domain.Tags,
			})
		}

		if resp.NextToken == nil {
			break
		}
		params.NextToken = resp.NextToken
	}

	return resources, nil
}

type CustomerProfilesDomain struct {
	svc           CustomerProfilesDomainClient
	Name          *string           `description:"The name of the Customer Profiles domain"`
	CreatedAt     *time.Time        `description:"When the Customer Profiles domain was created"`
	LastUpdatedAt *time.Time        `description:"When the Customer Profiles domain was last updated"`
	Tags          map[string]string `description:"The tags associated with the Customer Profiles domain"`
}

func (r *CustomerProfilesDomain) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteDomain(ctx, &customerprofiles.DeleteDomainInput{
		DomainName: r.Name,
	})
	return err
}

func (r *CustomerProfilesDomain) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *CustomerProfilesDomain) String() string {
	return aws.ToString(r.Name)
}
