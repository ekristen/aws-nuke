package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/appintegrations"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AppIntegrationsEventIntegrationResource = "AppIntegrationsEventIntegration"

// AppIntegrationsEventIntegrationClient is the subset of the AppIntegrations API used by
// AppIntegrationsEventIntegration, so it can be mocked.
type AppIntegrationsEventIntegrationClient interface {
	ListEventIntegrations(ctx context.Context, params *appintegrations.ListEventIntegrationsInput,
		optFns ...func(*appintegrations.Options)) (*appintegrations.ListEventIntegrationsOutput, error)
	DeleteEventIntegration(ctx context.Context, params *appintegrations.DeleteEventIntegrationInput,
		optFns ...func(*appintegrations.Options)) (*appintegrations.DeleteEventIntegrationOutput, error)
}

func init() {
	registry.Register(&registry.Registration{
		Name:     AppIntegrationsEventIntegrationResource,
		Scope:    nuke.Account,
		Resource: &AppIntegrationsEventIntegration{},
		Lister:   &AppIntegrationsEventIntegrationLister{},
		DependsOn: []string{
			ConnectInstanceResource,
		},
	})
}

type AppIntegrationsEventIntegrationLister struct {
	mockSvc AppIntegrationsEventIntegrationClient
}

func (l *AppIntegrationsEventIntegrationLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)

	var svc AppIntegrationsEventIntegrationClient
	if l.mockSvc != nil {
		svc = l.mockSvc
	} else {
		svc = appintegrations.NewFromConfig(*opts.Config)
	}

	var resources []resource.Resource

	paginator := appintegrations.NewListEventIntegrationsPaginator(svc, &appintegrations.ListEventIntegrationsInput{
		MaxResults: aws.Int32(50),
	})
	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, integration := range resp.EventIntegrations {
			resources = append(resources, &AppIntegrationsEventIntegration{
				svc:            svc,
				Name:           integration.Name,
				ARN:            integration.EventIntegrationArn,
				EventBridgeBus: integration.EventBridgeBus,
				Tags:           integration.Tags,
			})
		}
	}

	return resources, nil
}

type AppIntegrationsEventIntegration struct {
	svc            AppIntegrationsEventIntegrationClient
	Name           *string           `description:"The name of the event integration"`
	ARN            *string           `description:"The ARN of the event integration"`
	EventBridgeBus *string           `description:"The EventBridge bus the event integration reads from"`
	Tags           map[string]string `description:"The tags associated with the event integration"`
}

func (r *AppIntegrationsEventIntegration) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteEventIntegration(ctx, &appintegrations.DeleteEventIntegrationInput{
		Name: r.Name,
	})
	return err
}

func (r *AppIntegrationsEventIntegration) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AppIntegrationsEventIntegration) String() string {
	return aws.ToString(r.Name)
}
