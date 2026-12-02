package resources

import (
	"context"
	"errors"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/connect"
	connecttypes "github.com/aws/aws-sdk-go-v2/service/connect/types"
	"github.com/aws/aws-sdk-go-v2/service/connectcampaignsv2"
	campaignstypes "github.com/aws/aws-sdk-go-v2/service/connectcampaignsv2/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const ConnectCampaignsV2InstanceConfigResource = "ConnectCampaignsV2InstanceConfig"

// ConnectCampaignsV2InstanceConfigClient is the subset of the Outbound Campaigns API used by
// ConnectCampaignsV2InstanceConfig, so it can be mocked.
type ConnectCampaignsV2InstanceConfigClient interface {
	GetConnectInstanceConfig(ctx context.Context, params *connectcampaignsv2.GetConnectInstanceConfigInput,
		optFns ...func(*connectcampaignsv2.Options)) (*connectcampaignsv2.GetConnectInstanceConfigOutput, error)
	ListConnectInstanceIntegrations(ctx context.Context, params *connectcampaignsv2.ListConnectInstanceIntegrationsInput,
		optFns ...func(*connectcampaignsv2.Options)) (*connectcampaignsv2.ListConnectInstanceIntegrationsOutput, error)
	DeleteConnectInstanceIntegration(ctx context.Context, params *connectcampaignsv2.DeleteConnectInstanceIntegrationInput,
		optFns ...func(*connectcampaignsv2.Options)) (*connectcampaignsv2.DeleteConnectInstanceIntegrationOutput, error)
	DeleteConnectInstanceConfig(ctx context.Context, params *connectcampaignsv2.DeleteConnectInstanceConfigInput,
		optFns ...func(*connectcampaignsv2.Options)) (*connectcampaignsv2.DeleteConnectInstanceConfigOutput, error)
}

func init() {
	registry.Register(&registry.Registration{
		Name:     ConnectCampaignsV2InstanceConfigResource,
		Scope:    nuke.Account,
		Resource: &ConnectCampaignsV2InstanceConfig{},
		Lister:   &ConnectCampaignsV2InstanceConfigLister{},
	})
}

// ConnectCampaignsV2InstanceConfigLister looks up the config of each Connect instance, as Campaigns
// cannot list them. The config outlives its instance, so Remove still works after the instance is gone.
type ConnectCampaignsV2InstanceConfigLister struct {
	mockSvc        ConnectCampaignsV2InstanceConfigClient
	mockConnectSvc connect.ListInstancesAPIClient
}

func (l *ConnectCampaignsV2InstanceConfigLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)

	var svc ConnectCampaignsV2InstanceConfigClient
	if l.mockSvc != nil {
		svc = l.mockSvc
	} else {
		svc = connectcampaignsv2.NewFromConfig(*opts.Config)
	}

	var connectSvc connect.ListInstancesAPIClient
	if l.mockConnectSvc != nil {
		connectSvc = l.mockConnectSvc
	} else {
		connectSvc = connect.NewFromConfig(*opts.CrossServiceConfig())
	}

	var resources []resource.Resource

	paginator := connect.NewListInstancesPaginator(connectSvc, &connect.ListInstancesInput{
		MaxResults: aws.Int32(10),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, instance := range resp.InstanceSummaryList {
			if instance.InstanceStatus != connecttypes.InstanceStatusActive {
				continue
			}

			cfg, err := svc.GetConnectInstanceConfig(ctx, &connectcampaignsv2.GetConnectInstanceConfigInput{
				ConnectInstanceId: instance.Id,
			})
			if err != nil {
				var notFound *campaignstypes.ResourceNotFoundException
				if errors.As(err, &notFound) {
					continue
				}
				return nil, err
			}

			r := &ConnectCampaignsV2InstanceConfig{
				svc:               svc,
				ConnectInstanceID: instance.Id,
				InstanceAlias:     instance.InstanceAlias,
			}
			if cfg.ConnectInstanceConfig != nil {
				r.ServiceLinkedRoleArn = cfg.ConnectInstanceConfig.ServiceLinkedRoleArn
			}
			resources = append(resources, r)
		}
	}

	return resources, nil
}

type ConnectCampaignsV2InstanceConfig struct {
	svc                  ConnectCampaignsV2InstanceConfigClient
	ConnectInstanceID    *string `description:"The identifier of the Connect instance the configuration belongs to"`
	InstanceAlias        *string `description:"The alias of the Connect instance the configuration belongs to"`
	ServiceLinkedRoleArn *string `description:"The service-linked role used by Outbound Campaigns for this instance"`
}

func (r *ConnectCampaignsV2InstanceConfig) Remove(ctx context.Context) error {
	if err := r.removeIntegrations(ctx); err != nil {
		return err
	}

	_, err := r.svc.DeleteConnectInstanceConfig(ctx, &connectcampaignsv2.DeleteConnectInstanceConfigInput{
		ConnectInstanceId:      r.ConnectInstanceID,
		CampaignDeletionPolicy: campaignstypes.CampaignDeletionPolicyDeleteAll,
	})
	return err
}

func (r *ConnectCampaignsV2InstanceConfig) removeIntegrations(ctx context.Context) error {
	paginator := connectcampaignsv2.NewListConnectInstanceIntegrationsPaginator(r.svc,
		&connectcampaignsv2.ListConnectInstanceIntegrationsInput{
			ConnectInstanceId: r.ConnectInstanceID,
		})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			var notFound *campaignstypes.ResourceNotFoundException
			if errors.As(err, &notFound) {
				return nil
			}
			return err
		}

		for _, summary := range resp.IntegrationSummaryList {
			identifier := campaignsIntegrationIdentifier(summary)
			if identifier == nil {
				continue
			}

			_, err := r.svc.DeleteConnectInstanceIntegration(ctx, &connectcampaignsv2.DeleteConnectInstanceIntegrationInput{
				ConnectInstanceId:     r.ConnectInstanceID,
				IntegrationIdentifier: identifier,
			})
			if err != nil {
				var notFound *campaignstypes.ResourceNotFoundException
				if errors.As(err, &notFound) {
					continue
				}
				return err
			}
		}
	}

	return nil
}

// campaignsIntegrationIdentifier maps a listed integration to its delete identifier, or nil if unknown.
func campaignsIntegrationIdentifier(summary campaignstypes.IntegrationSummary) campaignstypes.IntegrationIdentifier {
	switch v := summary.(type) {
	case *campaignstypes.IntegrationSummaryMemberQConnect:
		return &campaignstypes.IntegrationIdentifierMemberQConnect{
			Value: campaignstypes.QConnectIntegrationIdentifier{KnowledgeBaseArn: v.Value.KnowledgeBaseArn},
		}
	case *campaignstypes.IntegrationSummaryMemberCustomerProfiles:
		return &campaignstypes.IntegrationIdentifierMemberCustomerProfiles{
			Value: campaignstypes.CustomerProfilesIntegrationIdentifier{DomainArn: v.Value.DomainArn},
		}
	case *campaignstypes.IntegrationSummaryMemberLambda:
		return &campaignstypes.IntegrationIdentifierMemberLambda{
			Value: campaignstypes.LambdaIntegrationIdentifier{FunctionArn: v.Value.FunctionArn},
		}
	default:
		return nil
	}
}

func (r *ConnectCampaignsV2InstanceConfig) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *ConnectCampaignsV2InstanceConfig) String() string {
	return aws.ToString(r.ConnectInstanceID)
}
