package resources

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"
	amplifygen3types "github.com/aws/aws-sdk-go-v2/service/amplifygen3/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_amplifygen3"
)

const (
	testAG3ConnectorARN1 = "arn:aws:amplifygen3:us-east-2:012345678901:network-connector/connector-1"
	testAG3ConnectorARN2 = "arn:aws:amplifygen3:us-east-2:012345678901:network-connector/connector-2"
)

func testAG3Connector(svc AmplifyGen3API) *AmplifyGen3NetworkConnector {
	return &AmplifyGen3NetworkConnector{
		svc:  svc,
		Name: ptr.String("connector-1"),
	}
}

func testAG3ConnectorStatus(status amplifygen3types.NetworkConnectorStatus) *amplifygen3.GetNetworkConnectorOutput {
	return &amplifygen3.GetNetworkConnectorOutput{
		NetworkConnectorName: ptr.String("connector-1"),
		Status:               status,
	}
}

func Test_Mock_AmplifyGen3NetworkConnector_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	gomock.InOrder(
		// Every status is listed, including DELETING, so a stuck delete is never hidden.
		mockSvc.EXPECT().
			ListNetworkConnectors(gomock.Any(), gomock.Eq(&amplifygen3.ListNetworkConnectorsInput{
				MaxResults: ptr.Int32(50),
			}), gomock.Any()).
			Return(&amplifygen3.ListNetworkConnectorsOutput{
				NetworkConnectors: []amplifygen3types.NetworkConnectorSummary{
					{
						NetworkConnectorName: ptr.String("connector-1"),
						NetworkConnectorArn:  ptr.String(testAG3ConnectorARN1),
						Status:               amplifygen3types.NetworkConnectorStatusActive,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&amplifygen3.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAG3ConnectorARN1),
			})).
			Return(&amplifygen3.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListNetworkConnectors(gomock.Any(), gomock.Eq(&amplifygen3.ListNetworkConnectorsInput{
				MaxResults: ptr.Int32(50),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&amplifygen3.ListNetworkConnectorsOutput{
				NetworkConnectors: []amplifygen3types.NetworkConnectorSummary{
					{
						NetworkConnectorName: ptr.String("connector-2"),
						NetworkConnectorArn:  ptr.String(testAG3ConnectorARN2),
						Status:               amplifygen3types.NetworkConnectorStatusDeleting,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&amplifygen3.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAG3ConnectorARN2),
			})).
			Return(&amplifygen3.ListTagsForResourceOutput{}, nil),
	)

	lister := &AmplifyGen3NetworkConnectorLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*AmplifyGen3NetworkConnector)
	a.Equal("connector-1", *first.Name)
	a.Equal(testAG3ConnectorARN1, *first.ARN)
	a.Equal(amplifygen3types.NetworkConnectorStatusActive, first.Status)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	second := resources[1].(*AmplifyGen3NetworkConnector)
	a.Equal("connector-2", *second.Name)
	a.Equal(amplifygen3types.NetworkConnectorStatusDeleting, second.Status)
	a.Empty(second.Tags)
}

func Test_Mock_AmplifyGen3NetworkConnector_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	lister := &AmplifyGen3NetworkConnectorLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), amplifyGen3UnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AmplifyGen3NetworkConnector_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		ListNetworkConnectors(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&amplifygen3.ListNetworkConnectorsOutput{
			NetworkConnectors: []amplifygen3types.NetworkConnectorSummary{
				{NetworkConnectorName: ptr.String("connector-1"), NetworkConnectorArn: ptr.String(testAG3ConnectorARN1)},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testAG3AccessDenied("ListTagsForResource"))

	lister := &AmplifyGen3NetworkConnectorLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)
	a.Nil(resources[0].(*AmplifyGen3NetworkConnector).Tags)
}

func Test_Mock_AmplifyGen3NetworkConnector_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	listErr := testAG3AccessDenied("ListNetworkConnectors")
	mockSvc.EXPECT().
		ListNetworkConnectors(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AmplifyGen3NetworkConnectorLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_AmplifyGen3NetworkConnector_Properties(t *testing.T) {
	a := assert.New(t)

	connector := &AmplifyGen3NetworkConnector{
		Name:   ptr.String("connector-1"),
		ARN:    ptr.String(testAG3ConnectorARN1),
		Status: amplifygen3types.NetworkConnectorStatusActive,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := connector.Properties()

	a.Equal("connector-1", props.Get("Name"))
	a.Equal(testAG3ConnectorARN1, props.Get("ARN"))
	a.Equal("ACTIVE", props.Get("Status"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("connector-1", connector.String())
	a.Equal("", (&AmplifyGen3NetworkConnector{}).String())
}

func Test_Mock_AmplifyGen3NetworkConnector_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteNetworkConnector(gomock.Any(), gomock.Eq(&amplifygen3.DeleteNetworkConnectorInput{
			NetworkConnectorName: ptr.String("connector-1"),
		})).
		Return(&amplifygen3.DeleteNetworkConnectorOutput{
			Status: amplifygen3types.NetworkConnectorStatusDeleting,
		}, nil)

	connector := testAG3Connector(mockSvc)
	connector.waitChecks = 5

	a.Nil(connector.Remove(context.TODO()))
	a.Equal(1, connector.deleteAttempts)
	a.Equal(0, connector.waitChecks)
}

func Test_Mock_AmplifyGen3NetworkConnector_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteNetworkConnector(gomock.Any(), gomock.Any()).
		Return(nil, testAG3NotFound("DeleteNetworkConnector"))

	connector := testAG3Connector(mockSvc)

	a.Nil(connector.Remove(context.TODO()))
	a.Equal(0, connector.deleteAttempts)
}

func Test_Mock_AmplifyGen3NetworkConnector_RemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	// Only a conflict looks up the status; any other error is returned without further calls.
	deleteErr := testAG3Error("DeleteNetworkConnector", &amplifygen3types.ValidationException{Message: ptr.String("invalid")})
	mockSvc.EXPECT().
		DeleteNetworkConnector(gomock.Any(), gomock.Any()).
		Return(nil, deleteErr)

	connector := testAG3Connector(mockSvc)

	err := connector.Remove(context.TODO())
	a.ErrorIs(err, deleteErr)
	a.Equal(0, connector.deleteAttempts)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
}

func Test_Mock_AmplifyGen3NetworkConnector_RemoveConflictLookup(t *testing.T) {
	cases := []struct {
		name    string
		getErr  error
		wantNil bool
	}{
		{name: "gone", getErr: testAG3NotFound("GetNetworkConnector"), wantNil: true},
		{name: "get error", getErr: testAG3Throttled("GetNetworkConnector")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			conflict := testAG3Conflict("DeleteNetworkConnector")
			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteNetworkConnector(gomock.Any(), gomock.Any()).
					Return(nil, conflict),
				mockSvc.EXPECT().
					GetNetworkConnector(gomock.Any(), gomock.Eq(&amplifygen3.GetNetworkConnectorInput{
						NetworkConnectorName: ptr.String("connector-1"),
					})).
					Return(nil, c.getErr),
			)

			connector := testAG3Connector(mockSvc)

			err := connector.Remove(context.TODO())
			if c.wantNil {
				a.Nil(err)
				return
			}

			// The delete's own error is reported, not the failed lookup.
			var hold liberrors.ErrHoldResource
			a.ErrorIs(err, conflict)
			a.False(errors.As(err, &hold))
		})
	}
}

// Test_Mock_AmplifyGen3NetworkConnector_RemoveConflictStatusMatrix pins, for every status, what Remove does
// after a conflict. Only CREATING and UPDATING hold. A connector that is still attached to an environment is
// ACTIVE, and must fail, to be retried, rather than hold the run.
func Test_Mock_AmplifyGen3NetworkConnector_RemoveConflictStatusMatrix(t *testing.T) {
	statuses := append(amplifygen3types.NetworkConnectorStatus("").Values(), "UNKNOWN")

	for _, status := range statuses {
		t.Run(string(status), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			conflict := testAG3Conflict("DeleteNetworkConnector")
			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteNetworkConnector(gomock.Any(), gomock.Any()).
					Return(nil, conflict),
				mockSvc.EXPECT().
					GetNetworkConnector(gomock.Any(), gomock.Any()).
					Return(testAG3ConnectorStatus(status), nil),
			)

			connector := testAG3Connector(mockSvc)
			err := connector.Remove(context.TODO())

			var hold liberrors.ErrHoldResource
			switch status {
			case amplifygen3types.NetworkConnectorStatusDeleting:
				// A delete already in progress counts as an attempt, so its wait is capped too.
				a.Nil(err)
				a.Equal(1, connector.deleteAttempts)
			case amplifygen3types.NetworkConnectorStatusCreating, amplifygen3types.NetworkConnectorStatusUpdating:
				a.True(errors.As(err, &hold))
				a.ErrorContains(err, string(status))
				a.Equal(0, connector.deleteAttempts)
			default:
				a.ErrorIs(err, conflict)
				a.False(errors.As(err, &hold))
				a.Equal(0, connector.deleteAttempts)
			}
		})
	}
}

func Test_Mock_AmplifyGen3NetworkConnector_HandleWait(t *testing.T) {
	getErr := testAG3Throttled("GetNetworkConnector")

	cases := []struct {
		name    string
		getErr  error
		wantNil bool
	}{
		{name: "gone", getErr: testAG3NotFound("GetNetworkConnector"), wantNil: true},
		{name: "get error", getErr: getErr},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			mockSvc.EXPECT().
				GetNetworkConnector(gomock.Any(), gomock.Any()).
				Return(nil, c.getErr)

			err := testAG3Connector(mockSvc).HandleWait(context.TODO())
			if c.wantNil {
				a.Nil(err)
				return
			}

			var wait liberrors.ErrWaitResource
			a.ErrorIs(err, getErr)
			a.False(errors.As(err, &wait))
		})
	}
}

// Test_Mock_AmplifyGen3NetworkConnector_HandleWaitStatusMatrix pins, for every status after an accepted delete,
// whether HandleWait waits. Only DELETING waits; any settled status fails so the delete is retried.
func Test_Mock_AmplifyGen3NetworkConnector_HandleWaitStatusMatrix(t *testing.T) {
	statuses := append(amplifygen3types.NetworkConnectorStatus("").Values(), "UNKNOWN")

	for _, status := range statuses {
		t.Run(string(status), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			describe := testAG3ConnectorStatus(status)
			describe.StatusReason = ptr.String("interfaces could not be removed")

			mockSvc.EXPECT().
				GetNetworkConnector(gomock.Any(), gomock.Any()).
				Return(describe, nil)

			connector := testAG3Connector(mockSvc)
			connector.deleteAttempts = 1

			err := connector.HandleWait(context.TODO())

			var wait liberrors.ErrWaitResource
			switch status {
			case amplifygen3types.NetworkConnectorStatusDeleting:
				a.True(errors.As(err, &wait))
				a.Equal(1, connector.waitChecks)
			case amplifygen3types.NetworkConnectorStatusDeleteFailed:
				a.False(errors.As(err, &wait))
				a.ErrorContains(err, "deletion failed (interfaces could not be removed)")
				a.ErrorContains(err, "status is DELETE_FAILED")
			default:
				a.False(errors.As(err, &wait))
				a.ErrorContains(err, "network connector is not being deleted, status is "+string(status))
			}
		})
	}
}

func Test_Mock_AmplifyGen3NetworkConnector_HandleWaitChecksCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteNetworkConnector(gomock.Any(), gomock.Any()).
		Return(&amplifygen3.DeleteNetworkConnectorOutput{}, nil)
	mockSvc.EXPECT().
		GetNetworkConnector(gomock.Any(), gomock.Any()).
		Return(testAG3ConnectorStatus(amplifygen3types.NetworkConnectorStatusDeleting), nil).
		Times(amplifyGen3MaxWaitChecks + 1)

	connector := testAG3Connector(mockSvc)
	a.NoError(connector.Remove(context.TODO()))

	var wait liberrors.ErrWaitResource
	for range amplifyGen3MaxWaitChecks {
		a.True(errors.As(connector.HandleWait(context.TODO()), &wait))
	}

	err := connector.HandleWait(context.TODO())
	a.False(errors.As(err, &wait))
	a.ErrorContains(err, fmt.Sprintf("status is DELETING after %d checks", amplifyGen3MaxWaitChecks))
}

// A connector that is still attached fails Remove with a conflict, and HandleWait in the same pass must report
// that conflict rather than wait, since nothing is being deleted.
func Test_Mock_AmplifyGen3NetworkConnector_HandleWaitReportsRemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	conflict := testAG3Conflict("DeleteNetworkConnector")
	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteNetworkConnector(gomock.Any(), gomock.Any()).
			Return(nil, conflict),
		mockSvc.EXPECT().
			GetNetworkConnector(gomock.Any(), gomock.Any()).
			Return(testAG3ConnectorStatus(amplifygen3types.NetworkConnectorStatusActive), nil).
			Times(2),
	)

	connector := testAG3Connector(mockSvc)

	a.ErrorIs(connector.Remove(context.TODO()), conflict)

	err := connector.HandleWait(context.TODO())
	a.ErrorIs(err, conflict)
	a.ErrorContains(err, "status is ACTIVE")

	var wait liberrors.ErrWaitResource
	a.False(errors.As(err, &wait))
}

// A delete that keeps ending in DELETE_FAILED is started at most amplifyGen3MaxDeleteAttempts times, after
// which Remove and HandleWait return the same error, so the item stays failed and the run ends.
func Test_Mock_AmplifyGen3NetworkConnector_RemoveAttemptsCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	connector := testAG3Connector(mockSvc)
	deleteFailed := testAG3ConnectorStatus(amplifygen3types.NetworkConnectorStatusDeleteFailed)

	var hold liberrors.ErrHoldResource
	var wait liberrors.ErrWaitResource

	// Each round is a Failed item in one libnuke pass: Remove, then HandleWait.
	for range amplifyGen3MaxDeleteAttempts {
		gomock.InOrder(
			mockSvc.EXPECT().
				DeleteNetworkConnector(gomock.Any(), gomock.Any()).
				Return(&amplifygen3.DeleteNetworkConnectorOutput{}, nil),
			mockSvc.EXPECT().
				GetNetworkConnector(gomock.Any(), gomock.Any()).
				Return(deleteFailed, nil),
		)

		a.NoError(connector.Remove(context.TODO()))

		err := connector.HandleWait(context.TODO())
		a.Error(err)
		a.False(errors.As(err, &wait))
	}

	// No further delete is started: DeleteNetworkConnector has no expectation left.
	mockSvc.EXPECT().
		GetNetworkConnector(gomock.Any(), gomock.Any()).
		Return(deleteFailed, nil)

	capMsg := fmt.Sprintf("did not complete after %d attempts", amplifyGen3MaxDeleteAttempts)

	capErr := connector.Remove(context.TODO())
	a.ErrorContains(capErr, capMsg)
	a.False(errors.As(capErr, &hold))

	err := connector.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.ErrorContains(err, "DELETE_FAILED")
	a.False(errors.As(err, &wait))
}
