package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/service/sagemaker"
)

// SageMakerAPI defines the interface for the AWS SDK v2 SageMaker API operations.
// Defined for dependency injection and test mocking.
type SageMakerAPI interface {
	ListMlflowTrackingServers(ctx context.Context, params *sagemaker.ListMlflowTrackingServersInput,
		optFns ...func(*sagemaker.Options)) (*sagemaker.ListMlflowTrackingServersOutput, error)
	DescribeMlflowTrackingServer(ctx context.Context, params *sagemaker.DescribeMlflowTrackingServerInput,
		optFns ...func(*sagemaker.Options)) (*sagemaker.DescribeMlflowTrackingServerOutput, error)
	DeleteMlflowTrackingServer(ctx context.Context, params *sagemaker.DeleteMlflowTrackingServerInput,
		optFns ...func(*sagemaker.Options)) (*sagemaker.DeleteMlflowTrackingServerOutput, error)
	ListMlflowApps(ctx context.Context, params *sagemaker.ListMlflowAppsInput,
		optFns ...func(*sagemaker.Options)) (*sagemaker.ListMlflowAppsOutput, error)
	DescribeMlflowApp(ctx context.Context, params *sagemaker.DescribeMlflowAppInput,
		optFns ...func(*sagemaker.Options)) (*sagemaker.DescribeMlflowAppOutput, error)
	DeleteMlflowApp(ctx context.Context, params *sagemaker.DeleteMlflowAppInput,
		optFns ...func(*sagemaker.Options)) (*sagemaker.DeleteMlflowAppOutput, error)
	ListTags(ctx context.Context, params *sagemaker.ListTagsInput,
		optFns ...func(*sagemaker.Options)) (*sagemaker.ListTagsOutput, error)
}
