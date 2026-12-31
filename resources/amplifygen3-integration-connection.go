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

const AmplifyGen3IntegrationConnectionResource = "AmplifyGen3IntegrationConnection"

func init() {
	registry.Register(&registry.Registration{
		Name:     AmplifyGen3IntegrationConnectionResource,
		Scope:    nuke.Account,
		Resource: &AmplifyGen3IntegrationConnection{},
		Lister:   &AmplifyGen3IntegrationConnectionLister{},
		// A connection links an integration to an environment. Deleting the environment, or its app, is expected
		// to remove the connection too; if it doesn't, the connection is deleted on its own. Deleting a connection
		// first works as well.
		DependsOn: []string{
			AmplifyGen3AppResource,
			AmplifyGen3EnvironmentResource,
		},
		AlternativeResource: "AWS::AmplifyGen3::IntegrationConnection",
	})
}

type AmplifyGen3IntegrationConnectionLister struct {
	AmplifyGen3
	svc AmplifyGen3API
}

func (l *AmplifyGen3IntegrationConnectionLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = amplifygen3.NewFromConfig(*opts.Config)
	}

	paginator := amplifygen3.NewListIntegrationConnectionsPaginator(svc, &amplifygen3.ListIntegrationConnectionsInput{
		MaxResults: aws.Int32(amplifyGen3MaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, item := range resp.IntegrationConnections {
			resources = append(resources, &AmplifyGen3IntegrationConnection{
				svc:             svc,
				ID:              item.ConnectionId,
				IntegrationName: item.IntegrationName,
				IntegrationARN:  item.IntegrationArn,
				EnvironmentARN:  item.EnvironmentArn,
				CreatedAt:       item.CreatedAt,
				UpdatedAt:       item.UpdatedAt,
			})
		}
	}

	return resources, nil
}

// AmplifyGen3IntegrationConnection connects an Amplify Gen 3 integration to an environment. It has no ARN and
// no tags.
type AmplifyGen3IntegrationConnection struct {
	svc AmplifyGen3API

	ID              *string    `description:"The ID of the integration connection"`
	IntegrationName *string    `description:"The name of the connected integration"`
	IntegrationARN  *string    `description:"The ARN of the connected integration"`
	EnvironmentARN  *string    `description:"The ARN of the connected environment"`
	CreatedAt       *time.Time `description:"The time that the integration connection was created"`
	UpdatedAt       *time.Time `description:"The time that the integration connection was last updated"`
}

func (r *AmplifyGen3IntegrationConnection) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteIntegrationConnection(ctx, &amplifygen3.DeleteIntegrationConnectionInput{
		ConnectionId: r.ID,
	})

	// Not found also covers a connection that was removed with its environment.
	if amplifyGen3IsNotFound(err) {
		return nil
	}

	return err
}

func (r *AmplifyGen3IntegrationConnection) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AmplifyGen3IntegrationConnection) String() string {
	return ptr.ToString(r.ID)
}
