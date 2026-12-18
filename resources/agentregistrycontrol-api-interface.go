package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol"
)

// AgentRegistryAPI defines the interface for AWS Agent Registry control plane API operations.
// Defined for dependency injection and test mocking.
type AgentRegistryAPI interface {
	ListRegistries(ctx context.Context, params *agentregistrycontrol.ListRegistriesInput,
		optFns ...func(*agentregistrycontrol.Options)) (*agentregistrycontrol.ListRegistriesOutput, error)
	GetRegistry(ctx context.Context, params *agentregistrycontrol.GetRegistryInput,
		optFns ...func(*agentregistrycontrol.Options)) (*agentregistrycontrol.GetRegistryOutput, error)
	UpdateRegistry(ctx context.Context, params *agentregistrycontrol.UpdateRegistryInput,
		optFns ...func(*agentregistrycontrol.Options)) (*agentregistrycontrol.UpdateRegistryOutput, error)
	DeleteRegistry(ctx context.Context, params *agentregistrycontrol.DeleteRegistryInput,
		optFns ...func(*agentregistrycontrol.Options)) (*agentregistrycontrol.DeleteRegistryOutput, error)
	ListRegistryRecords(ctx context.Context, params *agentregistrycontrol.ListRegistryRecordsInput,
		optFns ...func(*agentregistrycontrol.Options)) (*agentregistrycontrol.ListRegistryRecordsOutput, error)
	GetRegistryRecord(ctx context.Context, params *agentregistrycontrol.GetRegistryRecordInput,
		optFns ...func(*agentregistrycontrol.Options)) (*agentregistrycontrol.GetRegistryRecordOutput, error)
	DeleteRegistryRecord(ctx context.Context, params *agentregistrycontrol.DeleteRegistryRecordInput,
		optFns ...func(*agentregistrycontrol.Options)) (*agentregistrycontrol.DeleteRegistryRecordOutput, error)
	UnquarantineRegisteredWorkload(ctx context.Context, params *agentregistrycontrol.UnquarantineRegisteredWorkloadInput,
		optFns ...func(*agentregistrycontrol.Options)) (*agentregistrycontrol.UnquarantineRegisteredWorkloadOutput, error)
	ListPublishers(ctx context.Context, params *agentregistrycontrol.ListPublishersInput,
		optFns ...func(*agentregistrycontrol.Options)) (*agentregistrycontrol.ListPublishersOutput, error)
	GetPublisher(ctx context.Context, params *agentregistrycontrol.GetPublisherInput,
		optFns ...func(*agentregistrycontrol.Options)) (*agentregistrycontrol.GetPublisherOutput, error)
	DeletePublisher(ctx context.Context, params *agentregistrycontrol.DeletePublisherInput,
		optFns ...func(*agentregistrycontrol.Options)) (*agentregistrycontrol.DeletePublisherOutput, error)
	ListPublisherAssociations(ctx context.Context, params *agentregistrycontrol.ListPublisherAssociationsInput,
		optFns ...func(*agentregistrycontrol.Options)) (*agentregistrycontrol.ListPublisherAssociationsOutput, error)
	DisassociatePublisher(ctx context.Context, params *agentregistrycontrol.DisassociatePublisherInput,
		optFns ...func(*agentregistrycontrol.Options)) (*agentregistrycontrol.DisassociatePublisherOutput, error)
	ListTagsForResource(ctx context.Context, params *agentregistrycontrol.ListTagsForResourceInput,
		optFns ...func(*agentregistrycontrol.Options)) (*agentregistrycontrol.ListTagsForResourceOutput, error)
}
