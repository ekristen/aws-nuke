package resources

import (
	"context"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol"
	agentregistrytypes "github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol/types"
	agentcoretypes "github.com/aws/aws-sdk-go-v2/service/bedrockagentcorecontrol/types"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_agentregistrycontrol"
)

func Test_BedrockAgentCore_HarnessesSupportedInRegion(t *testing.T) {
	a := assert.New(t)

	a.True(harnessesSupportedInRegion("us-east-2"))

	// A region where memories and workload identities live but agent runtimes, and so
	// harnesses, do not.
	a.False(harnessesSupportedInRegion("eu-west-3"))
}

func Test_BedrockAgentCore_ResourceIDFromARN(t *testing.T) {
	a := assert.New(t)

	a.Equal("QA_security_tester-mHkVi5HLjc", resourceIDFromARN(
		ptr.String("arn:aws:bedrock-agentcore:us-east-2:123456789012:memory/QA_security_tester-mHkVi5HLjc")))

	a.Equal("harness_QA_security_tester-bYsDsZHqxV", resourceIDFromARN(
		ptr.String("arn:aws:bedrock-agentcore:us-east-2:123456789012:workload-identity-directory/default/"+
			"workload-identity/harness_QA_security_tester-bYsDsZHqxV")))

	a.Equal("", resourceIDFromARN(nil))
	a.Equal("", resourceIDFromARN(ptr.String("not-an-arn")))
}

func Test_BedrockAgentCore_HarnessManagedResources_AddHarness(t *testing.T) {
	a := assert.New(t)

	managed := &harnessManagedResources{
		AgentRuntimes: map[string]string{},
		Memories:      map[string]string{},
	}

	managed.addHarness(nil)
	a.Empty(managed.AgentRuntimes)
	a.Empty(managed.Memories)

	managed.addHarness(&agentcoretypes.Harness{
		HarnessId: ptr.String("QA_security_tester-VgVWqqFI79"),
		Environment: &agentcoretypes.HarnessEnvironmentProviderMemberAgentCoreRuntimeEnvironment{
			Value: agentcoretypes.HarnessAgentCoreRuntimeEnvironment{
				AgentRuntimeId: ptr.String("harness_QA_security_tester-bYsDsZHqxV"),
			},
		},
		Memory: &agentcoretypes.HarnessMemoryConfigurationMemberManagedMemoryConfiguration{
			Value: agentcoretypes.HarnessManagedMemoryConfiguration{
				Arn: ptr.String("arn:aws:bedrock-agentcore:us-east-2:123456789012:memory/" +
					"QA_security_tester-mHkVi5HLjc"),
			},
		},
	})

	a.Equal(map[string]string{
		"harness_QA_security_tester-bYsDsZHqxV": "QA_security_tester-VgVWqqFI79",
	}, managed.AgentRuntimes)
	a.Equal(map[string]string{
		"QA_security_tester-mHkVi5HLjc": "QA_security_tester-VgVWqqFI79",
	}, managed.Memories)
}

// A memory the caller created and pointed the harness at is not owned by the harness,
// so it stays deletable on its own.
func Test_BedrockAgentCore_HarnessManagedResources_UnmanagedMemory(t *testing.T) {
	a := assert.New(t)

	managed := &harnessManagedResources{
		AgentRuntimes: map[string]string{},
		Memories:      map[string]string{},
	}

	managed.addHarness(&agentcoretypes.Harness{
		HarnessId: ptr.String("QA_security_tester-VgVWqqFI79"),
		Memory: &agentcoretypes.HarnessMemoryConfigurationMemberAgentCoreMemoryConfiguration{
			Value: agentcoretypes.HarnessAgentCoreMemoryConfiguration{
				Arn: ptr.String("arn:aws:bedrock-agentcore:us-east-2:123456789012:memory/byo-mem-abc123"),
			},
		},
	})

	a.Empty(managed.Memories)
}

func Test_BedrockAgentCore_RegistryWorkloadIdentityName(t *testing.T) {
	a := assert.New(t)

	a.Equal("registry-Olb0p1W8eCXAG35A", registryWorkloadIdentityName("Olb0p1W8eCXAG35A"))
}

// A harness that is mid-deletion has usually lost its agent runtime already, but it
// still reports which runtime it ran on, which is what its workload identity is named
// after.
func Test_BedrockAgentCore_HarnessManagedResources_DeletingHarnessKeepsRuntime(t *testing.T) {
	a := assert.New(t)

	managed := &harnessManagedResources{
		AgentRuntimes: map[string]string{},
		Memories:      map[string]string{},
	}

	managed.addHarness(&agentcoretypes.Harness{
		HarnessId: ptr.String("harness_7j4xv-VgVWqqFI79"),
		Status:    agentcoretypes.HarnessStatusDeleting,
		Environment: &agentcoretypes.HarnessEnvironmentProviderMemberAgentCoreRuntimeEnvironment{
			Value: agentcoretypes.HarnessAgentCoreRuntimeEnvironment{
				AgentRuntimeId: ptr.String("harness_harness_7j4xv-5FLyDRBKrp"),
			},
		},
	})

	a.Equal(map[string]string{
		"harness_harness_7j4xv-5FLyDRBKrp": "harness_7j4xv-VgVWqqFI79",
	}, managed.AgentRuntimes)
}

// Registries now live in AWS Agent Registry, which names the workload identity it creates after the registry,
// so those identities have to be recognized as owned too.
func Test_Mock_BedrockAgentCore_AgentRegistryWorkloadIdentities(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListRegistries(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistriesInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListRegistriesOutput{
				Registries: []agentregistrytypes.RegistrySummary{
					{RegistryId: ptr.String("reg-1")},
					{RegistryId: nil},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListRegistries(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistriesInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListRegistriesOutput{
				Registries: []agentregistrytypes.RegistrySummary{
					{RegistryId: ptr.String("reg-2")},
				},
			}, nil),
	)

	owners := map[string]string{
		"runtime-identity": "agent runtime runtime-1",
	}

	addAgentRegistryWorkloadIdentities(context.TODO(), mockSvc, testListerOpts.Logger, owners)

	a.Equal(map[string]string{
		"runtime-identity": "agent runtime runtime-1",
		"registry-reg-1":   "agent registry reg-1",
		"registry-reg-2":   "agent registry reg-2",
	}, owners)
}

// The probe is best effort: a listing failure keeps what was found and treats the rest as standalone.
func Test_Mock_BedrockAgentCore_AgentRegistryWorkloadIdentitiesListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListRegistries(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(&agentregistrycontrol.ListRegistriesOutput{
				Registries: []agentregistrytypes.RegistrySummary{{RegistryId: ptr.String("reg-1")}},
				NextToken:  ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListRegistries(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(nil, testAgentRegistryAccessDenied("ListRegistries")),
	)

	owners := map[string]string{}
	addAgentRegistryWorkloadIdentities(context.TODO(), mockSvc, testListerOpts.Logger, owners)

	a.Equal(map[string]string{"registry-reg-1": "agent registry reg-1"}, owners)
}
