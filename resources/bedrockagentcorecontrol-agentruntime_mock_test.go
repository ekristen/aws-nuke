package resources

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/bedrockagentcorecontrol"
	agentcoretypes "github.com/aws/aws-sdk-go-v2/service/bedrockagentcorecontrol/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_bedrockagentcorecontrol"
)

func Test_BedrockAgentCoreAgentRuntime_Properties(t *testing.T) {
	a := assert.New(t)

	now := time.Now()

	resource := BedrockAgentCoreAgentRuntime{
		AgentRuntimeID:      ptr.String("test-runtime-id"),
		AgentRuntimeName:    ptr.String("test-runtime-name"),
		AgentRuntimeVersion: ptr.String("1.0"),
		Status:              "ACTIVE",
		Description:         ptr.String("Test runtime"),
		LastUpdatedAt:       &now,
	}

	props := resource.Properties()

	a.Equal("test-runtime-id", props.Get("AgentRuntimeID"))
	a.Equal("test-runtime-name", props.Get("AgentRuntimeName"))
	a.Equal("1.0", props.Get("AgentRuntimeVersion"))
	a.Equal("ACTIVE", props.Get("Status"))
	a.Equal("Test runtime", props.Get("Description"))
	a.Equal(now.Format(time.RFC3339), props.Get("LastUpdatedAt"))
}

func Test_BedrockAgentCoreAgentRuntime_String(t *testing.T) {
	a := assert.New(t)

	resource := BedrockAgentCoreAgentRuntime{
		AgentRuntimeID: ptr.String("test-runtime-id"),
	}

	a.Equal("test-runtime-id", resource.String())
}

func Test_BedrockAgentCoreAgentRuntime_Filter(t *testing.T) {
	a := assert.New(t)

	standalone := BedrockAgentCoreAgentRuntime{
		AgentRuntimeID: ptr.String("test-runtime-id"),
	}
	a.Nil(standalone.Filter())

	owned := BedrockAgentCoreAgentRuntime{
		AgentRuntimeID: ptr.String("test-runtime-id"),
		harness:        ptr.String("test-harness-id"),
	}
	a.EqualError(owned.Filter(), "managed by harness test-harness-id")
}

func newMockAgentRuntime(t *testing.T) (*BedrockAgentCoreAgentRuntime,
	*mock_bedrockagentcorecontrol.MockBedrockAgentCoreControlAPI) {
	ctrl := gomock.NewController(t)
	mockSvc := mock_bedrockagentcorecontrol.NewMockBedrockAgentCoreControlAPI(ctrl)

	return &BedrockAgentCoreAgentRuntime{
		svc:            mockSvc,
		AgentRuntimeID: ptr.String("test-runtime-id"),
	}, mockSvc
}

func Test_Mock_BedrockAgentCoreAgentRuntime_Remove_DefaultEndpointOnly(t *testing.T) {
	a := assert.New(t)
	runtime, mockSvc := newMockAgentRuntime(t)

	mockSvc.EXPECT().
		ListAgentRuntimeEndpoints(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&bedrockagentcorecontrol.ListAgentRuntimeEndpointsOutput{
			RuntimeEndpoints: []agentcoretypes.AgentRuntimeEndpoint{
				{Name: ptr.String("DEFAULT"), Status: agentcoretypes.AgentRuntimeEndpointStatusReady},
			},
		}, nil)

	mockSvc.EXPECT().
		DeleteAgentRuntime(gomock.Any(), &bedrockagentcorecontrol.DeleteAgentRuntimeInput{
			AgentRuntimeId: ptr.String("test-runtime-id"),
		}).
		Return(&bedrockagentcorecontrol.DeleteAgentRuntimeOutput{}, nil)

	a.Nil(runtime.Remove(context.TODO()))
}

func Test_Mock_BedrockAgentCoreAgentRuntime_Remove_DeletesCustomEndpointsAndHolds(t *testing.T) {
	a := assert.New(t)
	runtime, mockSvc := newMockAgentRuntime(t)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListAgentRuntimeEndpoints(gomock.Any(), &bedrockagentcorecontrol.ListAgentRuntimeEndpointsInput{
				AgentRuntimeId: ptr.String("test-runtime-id"),
				MaxResults:     ptr.Int32(100),
			}, gomock.Any()).
			Return(&bedrockagentcorecontrol.ListAgentRuntimeEndpointsOutput{
				RuntimeEndpoints: []agentcoretypes.AgentRuntimeEndpoint{
					{Name: ptr.String("DEFAULT"), Status: agentcoretypes.AgentRuntimeEndpointStatusReady},
					{Name: ptr.String("custom_one"), Status: agentcoretypes.AgentRuntimeEndpointStatusReady},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			DeleteAgentRuntimeEndpoint(gomock.Any(), &bedrockagentcorecontrol.DeleteAgentRuntimeEndpointInput{
				AgentRuntimeId: ptr.String("test-runtime-id"),
				EndpointName:   ptr.String("custom_one"),
			}).
			Return(&bedrockagentcorecontrol.DeleteAgentRuntimeEndpointOutput{}, nil),
		mockSvc.EXPECT().
			ListAgentRuntimeEndpoints(gomock.Any(), &bedrockagentcorecontrol.ListAgentRuntimeEndpointsInput{
				AgentRuntimeId: ptr.String("test-runtime-id"),
				MaxResults:     ptr.Int32(100),
				NextToken:      ptr.String("page-2"),
			}, gomock.Any()).
			Return(&bedrockagentcorecontrol.ListAgentRuntimeEndpointsOutput{
				RuntimeEndpoints: []agentcoretypes.AgentRuntimeEndpoint{
					{Name: ptr.String("custom_two"), Status: agentcoretypes.AgentRuntimeEndpointStatusDeleteFailed},
				},
			}, nil),
		mockSvc.EXPECT().
			DeleteAgentRuntimeEndpoint(gomock.Any(), &bedrockagentcorecontrol.DeleteAgentRuntimeEndpointInput{
				AgentRuntimeId: ptr.String("test-runtime-id"),
				EndpointName:   ptr.String("custom_two"),
			}).
			Return(&bedrockagentcorecontrol.DeleteAgentRuntimeEndpointOutput{}, nil),
	)

	err := runtime.Remove(context.TODO())

	var holdErr liberrors.ErrHoldResource
	a.True(errors.As(err, &holdErr))
	a.EqualError(err, "waiting for 2 endpoint(s) to be deleted")
}

func Test_Mock_BedrockAgentCoreAgentRuntime_Remove_HoldsWhileEndpointDeleting(t *testing.T) {
	a := assert.New(t)
	runtime, mockSvc := newMockAgentRuntime(t)

	mockSvc.EXPECT().
		ListAgentRuntimeEndpoints(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&bedrockagentcorecontrol.ListAgentRuntimeEndpointsOutput{
			RuntimeEndpoints: []agentcoretypes.AgentRuntimeEndpoint{
				{Name: ptr.String("custom_one"), Status: agentcoretypes.AgentRuntimeEndpointStatusDeleting},
			},
		}, nil)

	err := runtime.Remove(context.TODO())

	var holdErr liberrors.ErrHoldResource
	a.True(errors.As(err, &holdErr))
	a.EqualError(err, "waiting for 1 endpoint(s) to be deleted")
}

func Test_Mock_BedrockAgentCoreAgentRuntime_Remove_EndpointAlreadyGone(t *testing.T) {
	a := assert.New(t)
	runtime, mockSvc := newMockAgentRuntime(t)

	mockSvc.EXPECT().
		ListAgentRuntimeEndpoints(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&bedrockagentcorecontrol.ListAgentRuntimeEndpointsOutput{
			RuntimeEndpoints: []agentcoretypes.AgentRuntimeEndpoint{
				{Name: ptr.String("custom_one"), Status: agentcoretypes.AgentRuntimeEndpointStatusReady},
			},
		}, nil)

	mockSvc.EXPECT().
		DeleteAgentRuntimeEndpoint(gomock.Any(), gomock.Any()).
		Return(nil, &agentcoretypes.ResourceNotFoundException{Message: ptr.String("not found")})

	mockSvc.EXPECT().
		DeleteAgentRuntime(gomock.Any(), gomock.Any()).
		Return(&bedrockagentcorecontrol.DeleteAgentRuntimeOutput{}, nil)

	a.Nil(runtime.Remove(context.TODO()))
}

func Test_Mock_BedrockAgentCoreAgentRuntime_Remove_ListEndpointsError(t *testing.T) {
	a := assert.New(t)
	runtime, mockSvc := newMockAgentRuntime(t)

	mockSvc.EXPECT().
		ListAgentRuntimeEndpoints(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, errors.New("list failed"))

	a.EqualError(runtime.Remove(context.TODO()), "list failed")
}

func Test_Mock_BedrockAgentCoreAgentRuntime_Remove_DeleteEndpointError(t *testing.T) {
	a := assert.New(t)
	runtime, mockSvc := newMockAgentRuntime(t)

	mockSvc.EXPECT().
		ListAgentRuntimeEndpoints(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&bedrockagentcorecontrol.ListAgentRuntimeEndpointsOutput{
			RuntimeEndpoints: []agentcoretypes.AgentRuntimeEndpoint{
				{Name: ptr.String("custom_one"), Status: agentcoretypes.AgentRuntimeEndpointStatusCreating},
			},
		}, nil)

	mockSvc.EXPECT().
		DeleteAgentRuntimeEndpoint(gomock.Any(), gomock.Any()).
		Return(nil, &agentcoretypes.ConflictException{Message: ptr.String("endpoint is being created")})

	err := runtime.Remove(context.TODO())

	var conflict *agentcoretypes.ConflictException
	a.True(errors.As(err, &conflict))
}
