package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/service/continuum"
)

// ContinuumAPI defines the interface for AWS Continuum API operations.
// Defined for dependency injection and test mocking.
type ContinuumAPI interface {
	ListEnvironments(ctx context.Context, params *continuum.ListEnvironmentsInput,
		optFns ...func(*continuum.Options)) (*continuum.ListEnvironmentsOutput, error)
	GetEnvironment(ctx context.Context, params *continuum.GetEnvironmentInput,
		optFns ...func(*continuum.Options)) (*continuum.GetEnvironmentOutput, error)
	DeleteEnvironment(ctx context.Context, params *continuum.DeleteEnvironmentInput,
		optFns ...func(*continuum.Options)) (*continuum.DeleteEnvironmentOutput, error)
	ListPentests(ctx context.Context, params *continuum.ListPentestsInput,
		optFns ...func(*continuum.Options)) (*continuum.ListPentestsOutput, error)
	ListPentestJobs(ctx context.Context, params *continuum.ListPentestJobsInput,
		optFns ...func(*continuum.Options)) (*continuum.ListPentestJobsOutput, error)
	StopPentestJob(ctx context.Context, params *continuum.StopPentestJobInput,
		optFns ...func(*continuum.Options)) (*continuum.StopPentestJobOutput, error)
	ListPentestThreatModelRuns(ctx context.Context, params *continuum.ListPentestThreatModelRunsInput,
		optFns ...func(*continuum.Options)) (*continuum.ListPentestThreatModelRunsOutput, error)
	StopPentestThreatModelRun(ctx context.Context, params *continuum.StopPentestThreatModelRunInput,
		optFns ...func(*continuum.Options)) (*continuum.StopPentestThreatModelRunOutput, error)
	BatchDeletePentests(ctx context.Context, params *continuum.BatchDeletePentestsInput,
		optFns ...func(*continuum.Options)) (*continuum.BatchDeletePentestsOutput, error)
	ListCollectors(ctx context.Context, params *continuum.ListCollectorsInput,
		optFns ...func(*continuum.Options)) (*continuum.ListCollectorsOutput, error)
	GetCollector(ctx context.Context, params *continuum.GetCollectorInput,
		optFns ...func(*continuum.Options)) (*continuum.GetCollectorOutput, error)
	DeleteCollector(ctx context.Context, params *continuum.DeleteCollectorInput,
		optFns ...func(*continuum.Options)) (*continuum.DeleteCollectorOutput, error)
	ListIntegrations(ctx context.Context, params *continuum.ListIntegrationsInput,
		optFns ...func(*continuum.Options)) (*continuum.ListIntegrationsOutput, error)
	DeleteIntegration(ctx context.Context, params *continuum.DeleteIntegrationInput,
		optFns ...func(*continuum.Options)) (*continuum.DeleteIntegrationOutput, error)
	ListTargetDomains(ctx context.Context, params *continuum.ListTargetDomainsInput,
		optFns ...func(*continuum.Options)) (*continuum.ListTargetDomainsOutput, error)
	DeleteTargetDomain(ctx context.Context, params *continuum.DeleteTargetDomainInput,
		optFns ...func(*continuum.Options)) (*continuum.DeleteTargetDomainOutput, error)
	ListSupplyChainPolicies(ctx context.Context, params *continuum.ListSupplyChainPoliciesInput,
		optFns ...func(*continuum.Options)) (*continuum.ListSupplyChainPoliciesOutput, error)
	DeleteSupplyChainPolicy(ctx context.Context, params *continuum.DeleteSupplyChainPolicyInput,
		optFns ...func(*continuum.Options)) (*continuum.DeleteSupplyChainPolicyOutput, error)
	ListSupplyChainPolicyExceptions(ctx context.Context, params *continuum.ListSupplyChainPolicyExceptionsInput,
		optFns ...func(*continuum.Options)) (*continuum.ListSupplyChainPolicyExceptionsOutput, error)
	DeleteSupplyChainPolicyException(ctx context.Context, params *continuum.DeleteSupplyChainPolicyExceptionInput,
		optFns ...func(*continuum.Options)) (*continuum.DeleteSupplyChainPolicyExceptionOutput, error)
	ListTagsForResource(ctx context.Context, params *continuum.ListTagsForResourceInput,
		optFns ...func(*continuum.Options)) (*continuum.ListTagsForResourceOutput, error)
}
