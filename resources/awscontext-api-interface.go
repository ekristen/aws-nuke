package resources

import (
	"context"

	awscontext "github.com/aws/aws-sdk-go-v2/service/context"
)

// AWSContextAPI defines the interface for AWS Context API operations.
// Defined for dependency injection and test mocking.
type AWSContextAPI interface {
	ListAgentContexts(ctx context.Context, params *awscontext.ListAgentContextsInput,
		optFns ...func(*awscontext.Options)) (*awscontext.ListAgentContextsOutput, error)
	GetAgentContext(ctx context.Context, params *awscontext.GetAgentContextInput,
		optFns ...func(*awscontext.Options)) (*awscontext.GetAgentContextOutput, error)
	DeleteAgentContext(ctx context.Context, params *awscontext.DeleteAgentContextInput,
		optFns ...func(*awscontext.Options)) (*awscontext.DeleteAgentContextOutput, error)
	ListConnections(ctx context.Context, params *awscontext.ListConnectionsInput,
		optFns ...func(*awscontext.Options)) (*awscontext.ListConnectionsOutput, error)
	GetConnection(ctx context.Context, params *awscontext.GetConnectionInput,
		optFns ...func(*awscontext.Options)) (*awscontext.GetConnectionOutput, error)
	DeleteConnection(ctx context.Context, params *awscontext.DeleteConnectionInput,
		optFns ...func(*awscontext.Options)) (*awscontext.DeleteConnectionOutput, error)
	ListCurationPolicies(ctx context.Context, params *awscontext.ListCurationPoliciesInput,
		optFns ...func(*awscontext.Options)) (*awscontext.ListCurationPoliciesOutput, error)
	DeleteCurationPolicy(ctx context.Context, params *awscontext.DeleteCurationPolicyInput,
		optFns ...func(*awscontext.Options)) (*awscontext.DeleteCurationPolicyOutput, error)
	ListOntologies(ctx context.Context, params *awscontext.ListOntologiesInput,
		optFns ...func(*awscontext.Options)) (*awscontext.ListOntologiesOutput, error)
	DeleteOntology(ctx context.Context, params *awscontext.DeleteOntologyInput,
		optFns ...func(*awscontext.Options)) (*awscontext.DeleteOntologyOutput, error)
	ListOntologyInductions(ctx context.Context, params *awscontext.ListOntologyInductionsInput,
		optFns ...func(*awscontext.Options)) (*awscontext.ListOntologyInductionsOutput, error)
	CancelOntologyInduction(ctx context.Context, params *awscontext.CancelOntologyInductionInput,
		optFns ...func(*awscontext.Options)) (*awscontext.CancelOntologyInductionOutput, error)
	DeleteOntologyInduction(ctx context.Context, params *awscontext.DeleteOntologyInductionInput,
		optFns ...func(*awscontext.Options)) (*awscontext.DeleteOntologyInductionOutput, error)
	ListTagsForResource(ctx context.Context, params *awscontext.ListTagsForResourceInput,
		optFns ...func(*awscontext.Options)) (*awscontext.ListTagsForResourceOutput, error)
}
