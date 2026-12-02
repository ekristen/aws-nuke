package resources

import (
	"context"
	"errors"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"

	"github.com/aws/aws-sdk-go-v2/service/connect"
	connecttypes "github.com/aws/aws-sdk-go-v2/service/connect/types"
)

type mockConnectInstanceClient struct {
	mock.Mock
}

func (m *mockConnectInstanceClient) ListInstances(ctx context.Context, params *connect.ListInstancesInput,
	_ ...func(*connect.Options)) (*connect.ListInstancesOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*connect.ListInstancesOutput), args.Error(1)
}

func (m *mockConnectInstanceClient) ListTagsForResource(ctx context.Context, params *connect.ListTagsForResourceInput,
	_ ...func(*connect.Options)) (*connect.ListTagsForResourceOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*connect.ListTagsForResourceOutput), args.Error(1)
}

func (m *mockConnectInstanceClient) ListIntegrationAssociations(ctx context.Context,
	params *connect.ListIntegrationAssociationsInput,
	_ ...func(*connect.Options)) (*connect.ListIntegrationAssociationsOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*connect.ListIntegrationAssociationsOutput), args.Error(1)
}

func (m *mockConnectInstanceClient) DeleteIntegrationAssociation(ctx context.Context,
	params *connect.DeleteIntegrationAssociationInput,
	_ ...func(*connect.Options)) (*connect.DeleteIntegrationAssociationOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*connect.DeleteIntegrationAssociationOutput), args.Error(1)
}

func (m *mockConnectInstanceClient) DeleteInstance(ctx context.Context, params *connect.DeleteInstanceInput,
	_ ...func(*connect.Options)) (*connect.DeleteInstanceOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*connect.DeleteInstanceOutput), args.Error(1)
}

func Test_Mock_ConnectInstance_List(t *testing.T) {
	a := assert.New(t)
	mockSvc := new(mockConnectInstanceClient)
	arn := "arn:aws:connect:us-east-2:012345678901:instance/abc"

	mockSvc.On("ListInstances", mock.Anything, mock.Anything).Return(&connect.ListInstancesOutput{
		InstanceSummaryList: []connecttypes.InstanceSummary{{
			Id:             ptr.String("abc"),
			Arn:            ptr.String(arn),
			InstanceAlias:  ptr.String("my-contact-center"),
			InstanceStatus: connecttypes.InstanceStatusActive,
		}},
	}, nil)
	mockSvc.On("ListTagsForResource", mock.Anything, &connect.ListTagsForResourceInput{ResourceArn: ptr.String(arn)}).
		Return(&connect.ListTagsForResourceOutput{Tags: map[string]string{"Environment": "test"}}, nil)

	lister := ConnectInstanceLister{mockSvc: mockSvc}
	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	instance := resources[0].(*ConnectInstance)
	a.Equal("my-contact-center", instance.String())
	a.Equal("ACTIVE", instance.Properties().Get("Status"))
	a.Equal("test", instance.Properties().Get("tag:Environment"))
	mockSvc.AssertExpectations(t)
}

func Test_ConnectInstance_Filter(t *testing.T) {
	a := assert.New(t)

	a.NotNil((&ConnectInstance{Status: string(connecttypes.InstanceStatusCreationInProgress)}).Filter())
	a.Nil((&ConnectInstance{Status: string(connecttypes.InstanceStatusActive)}).Filter())
	a.Nil((&ConnectInstance{Status: string(connecttypes.InstanceStatusCreationFailed)}).Filter())
}

func Test_ConnectInstance_String(t *testing.T) {
	a := assert.New(t)

	a.Equal("alias", (&ConnectInstance{ID: ptr.String("abc"), Alias: ptr.String("alias")}).String())
	a.Equal("abc", (&ConnectInstance{ID: ptr.String("abc")}).String())
}

// Test_Mock_ConnectInstance_Remove_DeletesAssociationsFirst verifies that integration associations
// are removed before the instance, because they cannot be removed once it is gone.
func Test_Mock_ConnectInstance_Remove_DeletesAssociationsFirst(t *testing.T) {
	a := assert.New(t)
	mockSvc := new(mockConnectInstanceClient)

	mock.InOrder(
		mockSvc.On("ListIntegrationAssociations", mock.Anything, mock.Anything).Return(&connect.ListIntegrationAssociationsOutput{
			IntegrationAssociationSummaryList: []connecttypes.IntegrationAssociationSummary{
				{IntegrationAssociationId: ptr.String("event"), IntegrationType: connecttypes.IntegrationTypeEvent},
			},
		}, nil),
		mockSvc.On("DeleteIntegrationAssociation", mock.Anything, &connect.DeleteIntegrationAssociationInput{
			InstanceId: ptr.String("abc"), IntegrationAssociationId: ptr.String("event"),
		}).Return(&connect.DeleteIntegrationAssociationOutput{}, nil),
		mockSvc.On("DeleteInstance", mock.Anything, &connect.DeleteInstanceInput{InstanceId: ptr.String("abc")}).
			Return(&connect.DeleteInstanceOutput{}, nil),
	)

	instance := ConnectInstance{svc: mockSvc, ID: ptr.String("abc"), Status: string(connecttypes.InstanceStatusActive)}
	a.Nil(instance.Remove(context.TODO()))
	mockSvc.AssertExpectations(t)
}

func Test_Mock_ConnectInstance_Remove_IgnoresMissingAssociation(t *testing.T) {
	a := assert.New(t)
	mockSvc := new(mockConnectInstanceClient)

	mockSvc.On("ListIntegrationAssociations", mock.Anything, mock.Anything).Return(&connect.ListIntegrationAssociationsOutput{
		IntegrationAssociationSummaryList: []connecttypes.IntegrationAssociationSummary{
			{IntegrationAssociationId: ptr.String("gone")},
		},
	}, nil)
	mockSvc.On("DeleteIntegrationAssociation", mock.Anything, mock.Anything).
		Return(&connect.DeleteIntegrationAssociationOutput{}, &connecttypes.ResourceNotFoundException{})
	mockSvc.On("DeleteInstance", mock.Anything, mock.Anything).Return(&connect.DeleteInstanceOutput{}, nil)

	instance := ConnectInstance{svc: mockSvc, ID: ptr.String("abc"), Status: string(connecttypes.InstanceStatusActive)}
	a.Nil(instance.Remove(context.TODO()))
	mockSvc.AssertExpectations(t)
}

// Test_Mock_ConnectInstance_Remove_RetriesAfterAssociationError verifies that the instance is kept when an
// association cannot be removed, and that the next iteration relists and finishes the cleanup.
func Test_Mock_ConnectInstance_Remove_RetriesAfterAssociationError(t *testing.T) {
	a := assert.New(t)
	mockSvc := new(mockConnectInstanceClient)
	assocs := &connect.ListIntegrationAssociationsOutput{
		IntegrationAssociationSummaryList: []connecttypes.IntegrationAssociationSummary{
			{IntegrationAssociationId: ptr.String("stuck")},
		},
	}

	mockSvc.On("ListIntegrationAssociations", mock.Anything, mock.Anything).Return(assocs, nil).Twice()
	mockSvc.On("DeleteIntegrationAssociation", mock.Anything, mock.Anything).
		Return(&connect.DeleteIntegrationAssociationOutput{}, errors.New("throttled")).Once()

	instance := ConnectInstance{svc: mockSvc, ID: ptr.String("abc"), Status: string(connecttypes.InstanceStatusActive)}
	a.NotNil(instance.Remove(context.TODO()))
	mockSvc.AssertNotCalled(t, "DeleteInstance", mock.Anything, mock.Anything)

	mockSvc.On("DeleteIntegrationAssociation", mock.Anything, mock.Anything).
		Return(&connect.DeleteIntegrationAssociationOutput{}, nil).Once()
	mockSvc.On("DeleteInstance", mock.Anything, mock.Anything).Return(&connect.DeleteInstanceOutput{}, nil).Once()

	a.Nil(instance.Remove(context.TODO()))
	mockSvc.AssertExpectations(t)
}

// Test_Mock_ConnectInstance_Remove_FailedInstance verifies that associations are not listed for an
// inactive instance, because Connect rejects those calls.
func Test_Mock_ConnectInstance_Remove_FailedInstance(t *testing.T) {
	a := assert.New(t)
	mockSvc := new(mockConnectInstanceClient)
	mockSvc.On("DeleteInstance", mock.Anything, mock.Anything).Return(&connect.DeleteInstanceOutput{}, nil)

	instance := ConnectInstance{svc: mockSvc, ID: ptr.String("abc"), Status: string(connecttypes.InstanceStatusCreationFailed)}
	a.Nil(instance.Remove(context.TODO()))
	mockSvc.AssertNotCalled(t, "ListIntegrationAssociations", mock.Anything, mock.Anything)
	mockSvc.AssertExpectations(t)
}
