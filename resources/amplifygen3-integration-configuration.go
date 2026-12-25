package resources

import (
	"context"
	"time"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AmplifyGen3IntegrationConfigurationResource = "AmplifyGen3IntegrationConfiguration"

func init() {
	registry.Register(&registry.Registration{
		Name:     AmplifyGen3IntegrationConfigurationResource,
		Scope:    nuke.Account,
		Resource: &AmplifyGen3IntegrationConfiguration{},
		Lister:   &AmplifyGen3IntegrationConfigurationLister{},
		// An integration has to be disconnected from every environment before it can be deleted.
		DependsOn: []string{
			AmplifyGen3IntegrationConnectionResource,
		},
		AlternativeResource: "AWS::AmplifyGen3::IntegrationConfiguration",
	})
}

type AmplifyGen3IntegrationConfigurationLister struct {
	AmplifyGen3
	svc AmplifyGen3API
}

func (l *AmplifyGen3IntegrationConfigurationLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = amplifygen3.NewFromConfig(*opts.Config)
	}

	paginator := amplifygen3.NewListIntegrationConfigurationsPaginator(svc,
		&amplifygen3.ListIntegrationConfigurationsInput{
			MaxResults: aws.Int32(amplifyGen3MaxResults),
		})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		// The environment variables of an integration can hold secrets, so they aren't exposed.
		for i := range resp.IntegrationConfigurations {
			item := &resp.IntegrationConfigurations[i]

			resources = append(resources, &AmplifyGen3IntegrationConfiguration{
				svc:       svc,
				Name:      item.IntegrationName,
				ARN:       item.IntegrationArn,
				TypeID:    item.IntegrationTypeId,
				CreatedAt: item.CreatedAt,
				UpdatedAt: item.UpdatedAt,
				Tags:      amplifyGen3Tags(ctx, svc, opts.Logger, item.IntegrationArn),
			})
		}
	}

	return resources, nil
}

// AmplifyGen3IntegrationConfiguration is an Amplify Gen 3 integration, which belongs to the account, not to an
// app. Deleting it doesn't change the resource it points to.
type AmplifyGen3IntegrationConfiguration struct {
	svc AmplifyGen3API

	Name      *string           `description:"The name of the integration"`
	ARN       *string           `description:"The ARN of the integration"`
	TypeID    *string           `description:"The ID of the integration type"`
	CreatedAt *time.Time        `description:"The time that the integration was created"`
	UpdatedAt *time.Time        `description:"The time that the integration was last updated"`
	Tags      map[string]string `description:"The tags associated with the integration"`
}

// Remove deletes the integration. A refused delete, such as while the integration is still connected to an
// environment, is returned as is so it is retried, since the environment may be one the user chose to keep.
func (r *AmplifyGen3IntegrationConfiguration) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteIntegrationConfiguration(ctx, &amplifygen3.DeleteIntegrationConfigurationInput{
		IntegrationName: r.Name,
	})
	if amplifyGen3IsNotFound(err) {
		return nil
	}

	return err
}

func (r *AmplifyGen3IntegrationConfiguration) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AmplifyGen3IntegrationConfiguration) String() string {
	return ptr.ToString(r.Name)
}
