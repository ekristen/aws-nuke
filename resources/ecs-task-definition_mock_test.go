package resources

import (
	"context"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"

	"github.com/aws/aws-sdk-go-v2/service/ecs"
	ecstypes "github.com/aws/aws-sdk-go-v2/service/ecs/types"
)

type mockECSTaskDefinitionClient struct {
	mock.Mock
}

func (m *mockECSTaskDefinitionClient) ListTaskDefinitions(ctx context.Context, params *ecs.ListTaskDefinitionsInput,
	_ ...func(*ecs.Options)) (*ecs.ListTaskDefinitionsOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*ecs.ListTaskDefinitionsOutput), args.Error(1)
}

func (m *mockECSTaskDefinitionClient) DescribeTaskDefinition(ctx context.Context, params *ecs.DescribeTaskDefinitionInput,
	_ ...func(*ecs.Options)) (*ecs.DescribeTaskDefinitionOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*ecs.DescribeTaskDefinitionOutput), args.Error(1)
}

func (m *mockECSTaskDefinitionClient) DeregisterTaskDefinition(ctx context.Context,
	params *ecs.DeregisterTaskDefinitionInput,
	_ ...func(*ecs.Options)) (*ecs.DeregisterTaskDefinitionOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*ecs.DeregisterTaskDefinitionOutput), args.Error(1)
}

func (m *mockECSTaskDefinitionClient) DeleteTaskDefinitions(ctx context.Context, params *ecs.DeleteTaskDefinitionsInput,
	_ ...func(*ecs.Options)) (*ecs.DeleteTaskDefinitionsOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*ecs.DeleteTaskDefinitionsOutput), args.Error(1)
}

func Test_ECSTaskDefinition_Properties(t *testing.T) {
	r := &ECSTaskDefinition{
		arn:    ptr.String("arn:aws:ecs:us-east-1:123456789012:task-definition/my-family:1"),
		Name:   ptr.String("my-family"),
		Status: ptr.String(string(ecstypes.TaskDefinitionStatusActive)),
		Tags: []ecstypes.Tag{
			{Key: ptr.String("Environment"), Value: ptr.String("test")},
			{Key: ptr.String("aws-nuke"), Value: ptr.String("keep")},
		},
	}

	properties := r.Properties()

	assert.Equal(t, "my-family", properties.Get("Name"))
	assert.Equal(t, "ACTIVE", properties.Get("Status"))
	assert.Equal(t, "test", properties.Get("tag:Environment"))
	assert.Equal(t, "keep", properties.Get("tag:aws-nuke"))
}

func Test_Mock_ECSTaskDefinition_List(t *testing.T) {
	a := assert.New(t)

	mockSvc := new(mockECSTaskDefinitionClient)

	taskDefArn := "arn:aws:ecs:us-east-1:123456789012:task-definition/my-family:1"

	mockSvc.On("ListTaskDefinitions", mock.Anything, &ecs.ListTaskDefinitionsInput{
		MaxResults: ptr.Int32(100),
		Status:     ecstypes.TaskDefinitionStatusActive,
	}).Return(&ecs.ListTaskDefinitionsOutput{
		TaskDefinitionArns: []string{taskDefArn},
	}, nil)

	for _, status := range []ecstypes.TaskDefinitionStatus{
		ecstypes.TaskDefinitionStatusInactive,
		ecstypes.TaskDefinitionStatusDeleteInProgress,
	} {
		mockSvc.On("ListTaskDefinitions", mock.Anything, &ecs.ListTaskDefinitionsInput{
			MaxResults: ptr.Int32(100),
			Status:     status,
		}).Return(&ecs.ListTaskDefinitionsOutput{}, nil)
	}

	// The lister must ask for tags; DescribeTaskDefinition omits them otherwise.
	mockSvc.On("DescribeTaskDefinition", mock.Anything, &ecs.DescribeTaskDefinitionInput{
		TaskDefinition: ptr.String(taskDefArn),
		Include:        []ecstypes.TaskDefinitionField{ecstypes.TaskDefinitionFieldTags},
	}).Return(&ecs.DescribeTaskDefinitionOutput{
		TaskDefinition: &ecstypes.TaskDefinition{
			TaskDefinitionArn: ptr.String(taskDefArn),
			Family:            ptr.String("my-family"),
			Status:            ecstypes.TaskDefinitionStatusActive,
		},
		Tags: []ecstypes.Tag{
			{Key: ptr.String("aws-nuke"), Value: ptr.String("keep")},
		},
	}, nil)

	lister := &ECSTaskDefinitionLister{mockSvc: mockSvc}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	r := resources[0].(*ECSTaskDefinition)
	a.Equal(taskDefArn, r.String())
	a.Equal("my-family", *r.Name)
	a.Equal("keep", r.Properties().Get("tag:aws-nuke"))

	mockSvc.AssertExpectations(t)
}
