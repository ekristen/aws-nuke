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

const ContinuumIntegrationResource = "ContinuumIntegration"

func init() {
	registry.Register(&registry.Registration{
		Name:     ContinuumIntegrationResource,
		Scope:    nuke.Account,
		Resource: &ContinuumIntegration{},
		Lister:   &ContinuumIntegrationLister{},
		// Environments read their code sources through integrations, which are deleted after them.
		DependsOn: []string{
			ContinuumEnvironmentResource,
		},
	})
}

type ContinuumIntegrationLister struct {
	Continuum
	svc ContinuumAPI
}

func (l *ContinuumIntegrationLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = continuum.NewFromConfig(*opts.Config)
	}

	paginator := continuum.NewListIntegrationsPaginator(svc, &continuum.ListIntegrationsInput{
		MaxResults: aws.Int32(continuumMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range resp.Items {
			item := &resp.Items[i]
			resources = append(resources, &ContinuumIntegration{
				svc:       svc,
				ID:        item.IntegrationId,
				ARN:       item.IntegrationArn,
				Name:      item.Name,
				Type:      item.IntegrationType,
				KMSKeyID:  item.KmsKeyId,
				CreatedAt: item.CreatedAt,
				UpdatedAt: item.UpdatedAt,
				Tags:      continuumTags(ctx, svc, opts.Logger, item.IntegrationArn),
			})
		}
	}

	return resources, nil
}

// ContinuumIntegration is an AWS Continuum integration, a connection to a source provider such as a GitHub
// organization, a GitLab group or an S3 bucket. It holds the provider credentials.
type ContinuumIntegration struct {
	svc ContinuumAPI

	ID        *string                        `description:"The ID of the integration" libnuke:"uniqueKey"`
	ARN       *string                        `description:"The ARN of the integration"`
	Name      *string                        `description:"The name of the integration"`
	Type      continuumtypes.IntegrationType `description:"The provider type of the integration (GITHUB, GITLAB or S3)"`
	KMSKeyID  *string                        `description:"The ARN of the customer managed KMS key of the integration, if any"`
	CreatedAt *time.Time                     `description:"The time that the integration was created"`
	UpdatedAt *time.Time                     `description:"The time that the integration was last updated"`
	Tags      map[string]string              `description:"The tags associated with the integration"`
}

func (r *ContinuumIntegration) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteIntegration(ctx, &continuum.DeleteIntegrationInput{
		IntegrationId: r.ID,
	})
	if continuumIsNotFound(err) {
		return nil
	}

	// Any other error, including a conflict while an environment still uses the integration, is returned as
	// is and the delete is retried on the next pass.
	return err
}

func (r *ContinuumIntegration) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *ContinuumIntegration) String() string {
	return continuumDisplayName(r.Name, r.ID)
}
