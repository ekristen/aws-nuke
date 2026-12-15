package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/service/entityresolution"
)

// EntityResolutionAPI defines the interface for AWS Entity Resolution API operations.
// Defined for dependency injection and test mocking.
type EntityResolutionAPI interface {
	ListMatchingWorkflows(ctx context.Context, params *entityresolution.ListMatchingWorkflowsInput,
		optFns ...func(*entityresolution.Options)) (*entityresolution.ListMatchingWorkflowsOutput, error)
	DeleteMatchingWorkflow(ctx context.Context, params *entityresolution.DeleteMatchingWorkflowInput,
		optFns ...func(*entityresolution.Options)) (*entityresolution.DeleteMatchingWorkflowOutput, error)
	ListMatchingJobs(ctx context.Context, params *entityresolution.ListMatchingJobsInput,
		optFns ...func(*entityresolution.Options)) (*entityresolution.ListMatchingJobsOutput, error)
	ListSchemaMappings(ctx context.Context, params *entityresolution.ListSchemaMappingsInput,
		optFns ...func(*entityresolution.Options)) (*entityresolution.ListSchemaMappingsOutput, error)
	DeleteSchemaMapping(ctx context.Context, params *entityresolution.DeleteSchemaMappingInput,
		optFns ...func(*entityresolution.Options)) (*entityresolution.DeleteSchemaMappingOutput, error)
	ListIdMappingWorkflows(ctx context.Context, params *entityresolution.ListIdMappingWorkflowsInput,
		optFns ...func(*entityresolution.Options)) (*entityresolution.ListIdMappingWorkflowsOutput, error)
	DeleteIdMappingWorkflow(ctx context.Context, params *entityresolution.DeleteIdMappingWorkflowInput,
		optFns ...func(*entityresolution.Options)) (*entityresolution.DeleteIdMappingWorkflowOutput, error)
	ListIdMappingJobs(ctx context.Context, params *entityresolution.ListIdMappingJobsInput,
		optFns ...func(*entityresolution.Options)) (*entityresolution.ListIdMappingJobsOutput, error)
	ListIdNamespaces(ctx context.Context, params *entityresolution.ListIdNamespacesInput,
		optFns ...func(*entityresolution.Options)) (*entityresolution.ListIdNamespacesOutput, error)
	DeleteIdNamespace(ctx context.Context, params *entityresolution.DeleteIdNamespaceInput,
		optFns ...func(*entityresolution.Options)) (*entityresolution.DeleteIdNamespaceOutput, error)
	ListTagsForResource(ctx context.Context, params *entityresolution.ListTagsForResourceInput,
		optFns ...func(*entityresolution.Options)) (*entityresolution.ListTagsForResourceOutput, error)
}
