package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"
)

// AmplifyGen3API defines the interface for AWS Amplify Gen 3 API operations.
// Defined for dependency injection and test mocking.
type AmplifyGen3API interface {
	ListApps(ctx context.Context, params *amplifygen3.ListAppsInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.ListAppsOutput, error)
	GetApp(ctx context.Context, params *amplifygen3.GetAppInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.GetAppOutput, error)
	DeleteApp(ctx context.Context, params *amplifygen3.DeleteAppInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.DeleteAppOutput, error)
	ListEnvironments(ctx context.Context, params *amplifygen3.ListEnvironmentsInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.ListEnvironmentsOutput, error)
	GetEnvironment(ctx context.Context, params *amplifygen3.GetEnvironmentInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.GetEnvironmentOutput, error)
	DeleteEnvironment(ctx context.Context, params *amplifygen3.DeleteEnvironmentInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.DeleteEnvironmentOutput, error)
	ListDomainAssociationsForAccount(ctx context.Context, params *amplifygen3.ListDomainAssociationsForAccountInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.ListDomainAssociationsForAccountOutput, error)
	GetDomainAssociation(ctx context.Context, params *amplifygen3.GetDomainAssociationInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.GetDomainAssociationOutput, error)
	DeleteDomainAssociation(ctx context.Context, params *amplifygen3.DeleteDomainAssociationInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.DeleteDomainAssociationOutput, error)
	ListIntegrationConfigurations(ctx context.Context, params *amplifygen3.ListIntegrationConfigurationsInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.ListIntegrationConfigurationsOutput, error)
	DeleteIntegrationConfiguration(ctx context.Context, params *amplifygen3.DeleteIntegrationConfigurationInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.DeleteIntegrationConfigurationOutput, error)
	ListIntegrationConnections(ctx context.Context, params *amplifygen3.ListIntegrationConnectionsInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.ListIntegrationConnectionsOutput, error)
	DeleteIntegrationConnection(ctx context.Context, params *amplifygen3.DeleteIntegrationConnectionInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.DeleteIntegrationConnectionOutput, error)
	ListGitConnections(ctx context.Context, params *amplifygen3.ListGitConnectionsInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.ListGitConnectionsOutput, error)
	DeleteGitConnection(ctx context.Context, params *amplifygen3.DeleteGitConnectionInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.DeleteGitConnectionOutput, error)
	ListNetworkConnectors(ctx context.Context, params *amplifygen3.ListNetworkConnectorsInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.ListNetworkConnectorsOutput, error)
	GetNetworkConnector(ctx context.Context, params *amplifygen3.GetNetworkConnectorInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.GetNetworkConnectorOutput, error)
	DeleteNetworkConnector(ctx context.Context, params *amplifygen3.DeleteNetworkConnectorInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.DeleteNetworkConnectorOutput, error)
	ListSourceUploads(ctx context.Context, params *amplifygen3.ListSourceUploadsInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.ListSourceUploadsOutput, error)
	DeleteSourceUpload(ctx context.Context, params *amplifygen3.DeleteSourceUploadInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.DeleteSourceUploadOutput, error)
	ListTagsForResource(ctx context.Context, params *amplifygen3.ListTagsForResourceInput,
		optFns ...func(*amplifygen3.Options)) (*amplifygen3.ListTagsForResourceOutput, error)
}
