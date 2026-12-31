package resources

import (
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol"

	"github.com/ekristen/libnuke/pkg/registry"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

func Test_BedrockAgentCoreWorkloadIdentity_Properties(t *testing.T) {
	a := assert.New(t)

	createdTime := time.Now().Add(-24 * time.Hour)
	updatedTime := time.Now()

	resource := BedrockAgentCoreWorkloadIdentity{
		Name:            ptr.String("test-identity-name"),
		CreatedTime:     &createdTime,
		LastUpdatedTime: &updatedTime,
	}

	props := resource.Properties()

	a.Equal("test-identity-name", props.Get("Name"))
	a.Equal(createdTime.Format(time.RFC3339), props.Get("CreatedTime"))
	a.Equal(updatedTime.Format(time.RFC3339), props.Get("LastUpdatedTime"))
}

func Test_BedrockAgentCoreWorkloadIdentity_String(t *testing.T) {
	a := assert.New(t)

	resource := BedrockAgentCoreWorkloadIdentity{
		Name: ptr.String("test-identity-name"),
	}

	a.Equal("test-identity-name", resource.String())
}

func Test_BedrockAgentCoreWorkloadIdentity_Filter(t *testing.T) {
	a := assert.New(t)

	standalone := BedrockAgentCoreWorkloadIdentity{
		Name: ptr.String("test-workload-identity"),
	}
	a.Nil(standalone.Filter())

	owned := BedrockAgentCoreWorkloadIdentity{
		Name:  ptr.String("test-workload-identity"),
		owner: ptr.String("registry test-registry-id"),
	}
	a.EqualError(owned.Filter(), "linked to registry test-registry-id")
}

// An AWS Agent Registry registry is ordered before the workload identities, because the service deletes the
// identity a registry owns with the registry.
func Test_BedrockAgentCoreWorkloadIdentity_DependsOnAgentRegistry(t *testing.T) {
	a := assert.New(t)

	reg := registry.GetRegistration(BedrockAgentCoreWorkloadIdentityResource)
	a.NotNil(reg)
	a.Contains(reg.DependsOn, AgentRegistryRegistryResource)
}

// The Agent Registry owner probe gets a client only in a region the service is in. Elsewhere the client is a nil
// interface, which workloadIdentityOwners skips, and no config is read.
func Test_BedrockAgentCoreWorkloadIdentity_AgentRegistryOwnerClient(t *testing.T) {
	a := assert.New(t)

	supported := &nuke.ListerOpts{
		Region: &nuke.Region{Name: "us-east-2"},
		Config: &aws.Config{Region: "us-east-2"},
	}
	client := agentRegistryOwnerClient(supported)
	a.IsType(&agentregistrycontrol.Client{}, client)
	a.Equal("us-east-2", client.(*agentregistrycontrol.Client).Options().Region)

	// No Config: building a client here would panic.
	unsupported := &nuke.ListerOpts{
		Region: &nuke.Region{Name: "us-west-1"},
	}
	a.True(agentRegistryOwnerClient(unsupported) == nil)
}
