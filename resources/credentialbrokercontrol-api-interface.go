package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/service/credentialbrokercontrol"
)

// CredentialBrokerControlAPI defines the interface for AWS IAM Credential Broker control plane API operations.
// Defined for dependency injection and test mocking.
type CredentialBrokerControlAPI interface {
	ListCredentialProviderPools(ctx context.Context, params *credentialbrokercontrol.ListCredentialProviderPoolsInput,
		optFns ...func(*credentialbrokercontrol.Options)) (*credentialbrokercontrol.ListCredentialProviderPoolsOutput, error)
	GetCredentialProviderPool(ctx context.Context, params *credentialbrokercontrol.GetCredentialProviderPoolInput,
		optFns ...func(*credentialbrokercontrol.Options)) (*credentialbrokercontrol.GetCredentialProviderPoolOutput, error)
	DeleteCredentialProviderPool(ctx context.Context, params *credentialbrokercontrol.DeleteCredentialProviderPoolInput,
		optFns ...func(*credentialbrokercontrol.Options)) (*credentialbrokercontrol.DeleteCredentialProviderPoolOutput, error)
	ListCredentialProviders(ctx context.Context, params *credentialbrokercontrol.ListCredentialProvidersInput,
		optFns ...func(*credentialbrokercontrol.Options)) (*credentialbrokercontrol.ListCredentialProvidersOutput, error)
	GetCredentialProvider(ctx context.Context, params *credentialbrokercontrol.GetCredentialProviderInput,
		optFns ...func(*credentialbrokercontrol.Options)) (*credentialbrokercontrol.GetCredentialProviderOutput, error)
	DeleteCredentialProvider(ctx context.Context, params *credentialbrokercontrol.DeleteCredentialProviderInput,
		optFns ...func(*credentialbrokercontrol.Options)) (*credentialbrokercontrol.DeleteCredentialProviderOutput, error)
	ListTagsForResource(ctx context.Context, params *credentialbrokercontrol.ListTagsForResourceInput,
		optFns ...func(*credentialbrokercontrol.Options)) (*credentialbrokercontrol.ListTagsForResourceOutput, error)
}
