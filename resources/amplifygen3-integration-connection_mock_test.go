package resources

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"
	amplifygen3types "github.com/aws/aws-sdk-go-v2/service/amplifygen3/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_amplifygen3"
)

func Test_Mock_AmplifyGen3IntegrationConnection_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListIntegrationConnections(gomock.Any(), gomock.Eq(&amplifygen3.ListIntegrationConnectionsInput{
				MaxResults: ptr.Int32(50),
			}), gomock.Any()).
			Return(&amplifygen3.ListIntegrationConnectionsOutput{
				IntegrationConnections: []amplifygen3types.IntegrationConnectionSummary{
					{
						ConnectionId:    ptr.String("connection-1"),
						IntegrationName: ptr.String("integration-1"),
						IntegrationArn:  ptr.String(testAG3IntegrationARN1),
						EnvironmentArn:  ptr.String(testAG3EnvironmentARNPreview),
						CreatedAt:       &created,
						UpdatedAt:       &updated,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListIntegrationConnections(gomock.Any(), gomock.Eq(&amplifygen3.ListIntegrationConnectionsInput{
				MaxResults: ptr.Int32(50),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&amplifygen3.ListIntegrationConnectionsOutput{
				IntegrationConnections: []amplifygen3types.IntegrationConnectionSummary{
					{
						ConnectionId:    ptr.String("connection-2"),
						IntegrationName: ptr.String("integration-2"),
						IntegrationArn:  ptr.String(testAG3IntegrationARN2),
						EnvironmentArn:  ptr.String(testAG3EnvironmentARNStaging),
						CreatedAt:       &created,
					},
				},
			}, nil),
	)

	lister := &AmplifyGen3IntegrationConnectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*AmplifyGen3IntegrationConnection)
	a.Equal("connection-1", *first.ID)
	a.Equal("integration-1", *first.IntegrationName)
	a.Equal(testAG3IntegrationARN1, *first.IntegrationARN)
	a.Equal(testAG3EnvironmentARNPreview, *first.EnvironmentARN)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)

	second := resources[1].(*AmplifyGen3IntegrationConnection)
	a.Equal("connection-2", *second.ID)
	a.Equal(testAG3EnvironmentARNStaging, *second.EnvironmentARN)
	a.Nil(second.UpdatedAt)
}

func Test_Mock_AmplifyGen3IntegrationConnection_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	lister := &AmplifyGen3IntegrationConnectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), amplifyGen3UnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AmplifyGen3IntegrationConnection_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	listErr := testAG3Error("ListIntegrationConnections", &amplifygen3types.ValidationException{Message: ptr.String("invalid")})
	mockSvc.EXPECT().
		ListIntegrationConnections(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AmplifyGen3IntegrationConnectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_AmplifyGen3IntegrationConnection_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	connection := &AmplifyGen3IntegrationConnection{
		ID:              ptr.String("connection-1"),
		IntegrationName: ptr.String("integration-1"),
		IntegrationARN:  ptr.String(testAG3IntegrationARN1),
		EnvironmentARN:  ptr.String(testAG3EnvironmentARNPreview),
		CreatedAt:       &created,
		UpdatedAt:       &created,
	}

	props := connection.Properties()

	a.Equal("connection-1", props.Get("ID"))
	a.Equal("integration-1", props.Get("IntegrationName"))
	a.Equal(testAG3IntegrationARN1, props.Get("IntegrationARN"))
	a.Equal(testAG3EnvironmentARNPreview, props.Get("EnvironmentARN"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(created.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("connection-1", connection.String())
	a.Equal("", (&AmplifyGen3IntegrationConnection{}).String())
}

func Test_Mock_AmplifyGen3IntegrationConnection_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteIntegrationConnection(gomock.Any(), gomock.Eq(&amplifygen3.DeleteIntegrationConnectionInput{
			ConnectionId: ptr.String("connection-1"),
		})).
		Return(&amplifygen3.DeleteIntegrationConnectionOutput{}, nil)

	connection := &AmplifyGen3IntegrationConnection{
		svc: mockSvc,
		ID:  ptr.String("connection-1"),
	}

	a.Nil(connection.Remove(context.TODO()))
}

// A connection removed with its environment or app is gone.
func Test_Mock_AmplifyGen3IntegrationConnection_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteIntegrationConnection(gomock.Any(), gomock.Any()).
		Return(nil, testAG3NotFound("DeleteIntegrationConnection"))

	connection := &AmplifyGen3IntegrationConnection{
		svc: mockSvc,
		ID:  ptr.String("connection-1"),
	}

	a.Nil(connection.Remove(context.TODO()))
}

func Test_Mock_AmplifyGen3IntegrationConnection_RemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	deleteErr := testAG3Throttled("DeleteIntegrationConnection")
	mockSvc.EXPECT().
		DeleteIntegrationConnection(gomock.Any(), gomock.Any()).
		Return(nil, deleteErr)

	connection := &AmplifyGen3IntegrationConnection{
		svc: mockSvc,
		ID:  ptr.String("connection-1"),
	}

	err := connection.Remove(context.TODO())
	a.ErrorIs(err, deleteErr)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
}
