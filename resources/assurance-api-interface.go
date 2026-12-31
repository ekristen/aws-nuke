package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/service/assurance"
)

// AssuranceAPI defines the interface for AWS Assurance API operations.
// Defined for dependency injection and test mocking.
type AssuranceAPI interface {
	ListEnvironments(ctx context.Context, params *assurance.ListEnvironmentsInput,
		optFns ...func(*assurance.Options)) (*assurance.ListEnvironmentsOutput, error)
	GetEnvironment(ctx context.Context, params *assurance.GetEnvironmentInput,
		optFns ...func(*assurance.Options)) (*assurance.GetEnvironmentOutput, error)
	DeleteEnvironment(ctx context.Context, params *assurance.DeleteEnvironmentInput,
		optFns ...func(*assurance.Options)) (*assurance.DeleteEnvironmentOutput, error)
	ListProjects(ctx context.Context, params *assurance.ListProjectsInput,
		optFns ...func(*assurance.Options)) (*assurance.ListProjectsOutput, error)
	GetProject(ctx context.Context, params *assurance.GetProjectInput,
		optFns ...func(*assurance.Options)) (*assurance.GetProjectOutput, error)
	DeleteProject(ctx context.Context, params *assurance.DeleteProjectInput,
		optFns ...func(*assurance.Options)) (*assurance.DeleteProjectOutput, error)
	ListEnvironmentConnections(ctx context.Context, params *assurance.ListEnvironmentConnectionsInput,
		optFns ...func(*assurance.Options)) (*assurance.ListEnvironmentConnectionsOutput, error)
	DeleteEnvironmentConnection(ctx context.Context, params *assurance.DeleteEnvironmentConnectionInput,
		optFns ...func(*assurance.Options)) (*assurance.DeleteEnvironmentConnectionOutput, error)
	ListOutboundInvitations(ctx context.Context, params *assurance.ListOutboundInvitationsInput,
		optFns ...func(*assurance.Options)) (*assurance.ListOutboundInvitationsOutput, error)
	GetInvitation(ctx context.Context, params *assurance.GetInvitationInput,
		optFns ...func(*assurance.Options)) (*assurance.GetInvitationOutput, error)
	DeleteInvitation(ctx context.Context, params *assurance.DeleteInvitationInput,
		optFns ...func(*assurance.Options)) (*assurance.DeleteInvitationOutput, error)
	ListTagsForResource(ctx context.Context, params *assurance.ListTagsForResourceInput,
		optFns ...func(*assurance.Options)) (*assurance.ListTagsForResourceOutput, error)
}
