package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/connectcases"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const ConnectCasesDomainResource = "ConnectCasesDomain"

// ConnectCasesDomainClient is the subset of the Cases API used by ConnectCasesDomain, so it can be mocked.
type ConnectCasesDomainClient interface {
	ListDomains(ctx context.Context, params *connectcases.ListDomainsInput,
		optFns ...func(*connectcases.Options)) (*connectcases.ListDomainsOutput, error)
	ListTagsForResource(ctx context.Context, params *connectcases.ListTagsForResourceInput,
		optFns ...func(*connectcases.Options)) (*connectcases.ListTagsForResourceOutput, error)
	DeleteDomain(ctx context.Context, params *connectcases.DeleteDomainInput,
		optFns ...func(*connectcases.Options)) (*connectcases.DeleteDomainOutput, error)
}

func init() {
	registry.Register(&registry.Registration{
		Name:     ConnectCasesDomainResource,
		Scope:    nuke.Account,
		Resource: &ConnectCasesDomain{},
		Lister:   &ConnectCasesDomainLister{},
	})
}

type ConnectCasesDomainLister struct {
	mockSvc ConnectCasesDomainClient
}

func (l *ConnectCasesDomainLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)

	var svc ConnectCasesDomainClient
	if l.mockSvc != nil {
		svc = l.mockSvc
	} else {
		svc = connectcases.NewFromConfig(*opts.Config)
	}

	var resources []resource.Resource

	paginator := connectcases.NewListDomainsPaginator(svc, &connectcases.ListDomainsInput{})
	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, domain := range resp.Domains {
			var tags map[string]string
			if domain.DomainArn != nil {
				tagsResp, err := svc.ListTagsForResource(ctx, &connectcases.ListTagsForResourceInput{
					Arn: domain.DomainArn,
				})
				if err != nil {
					opts.Logger.WithError(err).Warnf("unable to fetch tags for cases domain: %s", *domain.DomainArn)
				} else {
					tags = make(map[string]string, len(tagsResp.Tags))
					for k, v := range tagsResp.Tags {
						tags[k] = aws.ToString(v)
					}
				}
			}

			resources = append(resources, &ConnectCasesDomain{
				svc:  svc,
				ID:   domain.DomainId,
				ARN:  domain.DomainArn,
				Name: domain.Name,
				Tags: tags,
			})
		}
	}

	return resources, nil
}

type ConnectCasesDomain struct {
	svc  ConnectCasesDomainClient
	ID   *string           `description:"The identifier of the Cases domain"`
	ARN  *string           `description:"The ARN of the Cases domain"`
	Name *string           `description:"The name of the Cases domain"`
	Tags map[string]string `description:"The tags associated with the Cases domain"`
}

func (r *ConnectCasesDomain) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteDomain(ctx, &connectcases.DeleteDomainInput{
		DomainId: r.ID,
	})
	return err
}

func (r *ConnectCasesDomain) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *ConnectCasesDomain) String() string {
	return aws.ToString(r.Name)
}
