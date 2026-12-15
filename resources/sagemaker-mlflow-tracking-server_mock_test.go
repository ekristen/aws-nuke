package resources

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/sagemaker"
	sagemakertypes "github.com/aws/aws-sdk-go-v2/service/sagemaker/types"
	"github.com/aws/smithy-go"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_sagemakerv2"
)

const (
	testSMTrackingServerARN1 = "arn:aws:sagemaker:us-east-2:012345678901:mlflow-tracking-server/server-1"
	testSMTrackingServerARN2 = "arn:aws:sagemaker:us-east-2:012345678901:mlflow-tracking-server/server-2"
)

// testSMTrackingServerRejected is how SageMaker rejects a delete of a tracking server in an undeletable
// state, wrapped the way the SDK client returns it.
var testSMTrackingServerRejected = &smithy.OperationError{
	ServiceID:     "SageMaker",
	OperationName: "DeleteMlflowTrackingServer",
	Err: &smithy.GenericAPIError{
		Code:    "ValidationException",
		Message: "cannot be deleted in its current state",
	},
}

// testSMTrackingServerAccessDenied is a delete that fails for a reason other than the server's state,
// wrapped the way the SDK client returns it.
var testSMTrackingServerAccessDenied = &smithy.OperationError{
	ServiceID:     "SageMaker",
	OperationName: "DeleteMlflowTrackingServer",
	Err: &smithy.GenericAPIError{
		Code:    "AccessDeniedException",
		Message: "denied",
	},
}

func Test_Mock_SageMakerMlflowTrackingServer_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	modified := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListMlflowTrackingServers(gomock.Any(), gomock.Eq(&sagemaker.ListMlflowTrackingServersInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&sagemaker.ListMlflowTrackingServersOutput{
				TrackingServerSummaries: []sagemakertypes.TrackingServerSummary{
					{
						TrackingServerName:   ptr.String("server-1"),
						TrackingServerArn:    ptr.String(testSMTrackingServerARN1),
						TrackingServerStatus: sagemakertypes.TrackingServerStatusCreated,
						IsActive:             sagemakertypes.IsTrackingServerActiveActive,
						MlflowVersion:        ptr.String("3.0"),
						CreationTime:         &created,
						LastModifiedTime:     &modified,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTags(gomock.Any(), gomock.Eq(&sagemaker.ListTagsInput{
				ResourceArn: ptr.String(testSMTrackingServerARN1),
			})).
			Return(&sagemaker.ListTagsOutput{
				Tags: []sagemakertypes.Tag{
					{Key: ptr.String("env"), Value: ptr.String("test")},
				},
			}, nil),
		mockSvc.EXPECT().
			ListMlflowTrackingServers(gomock.Any(), gomock.Eq(&sagemaker.ListMlflowTrackingServersInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&sagemaker.ListMlflowTrackingServersOutput{
				TrackingServerSummaries: []sagemakertypes.TrackingServerSummary{
					{
						TrackingServerName:   ptr.String("server-2"),
						TrackingServerArn:    ptr.String(testSMTrackingServerARN2),
						TrackingServerStatus: sagemakertypes.TrackingServerStatusStopped,
						IsActive:             sagemakertypes.IsTrackingServerActiveInactive,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTags(gomock.Any(), gomock.Eq(&sagemaker.ListTagsInput{
				ResourceArn: ptr.String(testSMTrackingServerARN2),
			})).
			Return(&sagemaker.ListTagsOutput{}, nil),
	)

	lister := &SageMakerMlflowTrackingServerLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*SageMakerMlflowTrackingServer)
	a.Equal("server-1", *first.Name)
	a.Equal(testSMTrackingServerARN1, *first.ARN)
	a.Equal(sagemakertypes.TrackingServerStatusCreated, first.Status)
	a.Equal(sagemakertypes.IsTrackingServerActiveActive, first.IsActive)
	a.Equal("3.0", *first.MlflowVersion)
	a.Equal(created, *first.CreationTime)
	a.Equal(modified, *first.LastModifiedTime)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	second := resources[1].(*SageMakerMlflowTrackingServer)
	a.Equal("server-2", *second.Name)
	a.Equal(testSMTrackingServerARN2, *second.ARN)
	a.Equal(sagemakertypes.TrackingServerStatusStopped, second.Status)
	a.Empty(second.Tags)
}

func Test_Mock_SageMakerMlflowTrackingServer_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	mockSvc.EXPECT().
		ListMlflowTrackingServers(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&sagemaker.ListMlflowTrackingServersOutput{
			TrackingServerSummaries: []sagemakertypes.TrackingServerSummary{
				{
					TrackingServerName: ptr.String("server-1"),
					TrackingServerArn:  ptr.String(testSMTrackingServerARN1),
				},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTags(gomock.Any(), gomock.Any()).
		Return(nil, &smithy.GenericAPIError{Code: "AccessDeniedException", Message: "denied"})

	lister := &SageMakerMlflowTrackingServerLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	server := resources[0].(*SageMakerMlflowTrackingServer)
	a.Equal("server-1", *server.Name)
	a.Nil(server.Tags)
}

func Test_Mock_SageMakerMlflowTrackingServer_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	listErr := &smithy.GenericAPIError{Code: "AccessDeniedException", Message: "denied"}
	mockSvc.EXPECT().
		ListMlflowTrackingServers(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &SageMakerMlflowTrackingServerLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_SageMakerMlflowTrackingServer_ListUnknownOperation(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	// SageMaker's answer in a region without tracking servers, such as the China regions.
	mockSvc.EXPECT().
		ListMlflowTrackingServers(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, &smithy.GenericAPIError{
			Code:    "UnknownOperationException",
			Message: "operation not supported",
		})

	lister := &SageMakerMlflowTrackingServerLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.True(errors.As(err, &skip))
}

func Test_Mock_SageMakerMlflowTrackingServer_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	modified := created.Add(time.Hour)
	server := &SageMakerMlflowTrackingServer{
		Name:             ptr.String("server-1"),
		ARN:              ptr.String(testSMTrackingServerARN1),
		Status:           sagemakertypes.TrackingServerStatusCreated,
		IsActive:         sagemakertypes.IsTrackingServerActiveActive,
		MlflowVersion:    ptr.String("3.0"),
		CreationTime:     &created,
		LastModifiedTime: &modified,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := server.Properties()

	a.Equal("server-1", props.Get("Name"))
	a.Equal(testSMTrackingServerARN1, props.Get("ARN"))
	a.Equal("Created", props.Get("Status"))
	a.Equal("Active", props.Get("IsActive"))
	a.Equal("3.0", props.Get("MlflowVersion"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreationTime"))
	a.Equal(modified.Format(time.RFC3339), props.Get("LastModifiedTime"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("server-1", server.String())
}

func Test_Mock_SageMakerMlflowTrackingServer_Filter(t *testing.T) {
	for _, status := range sagemakertypes.TrackingServerStatus("").Values() {
		t.Run(string(status), func(t *testing.T) {
			server := &SageMakerMlflowTrackingServer{
				Name:   ptr.String("server-1"),
				Status: status,
			}

			err := server.Filter()
			if status == sagemakertypes.TrackingServerStatusDeleting {
				assert.Error(t, err)
			} else {
				assert.NoError(t, err)
			}
		})
	}
}

func Test_Mock_SageMakerMlflowTrackingServer_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	mockSvc.EXPECT().
		DeleteMlflowTrackingServer(gomock.Any(), gomock.Eq(&sagemaker.DeleteMlflowTrackingServerInput{
			TrackingServerName: ptr.String("server-1"),
		})).
		Return(&sagemaker.DeleteMlflowTrackingServerOutput{
			TrackingServerArn: ptr.String(testSMTrackingServerARN1),
		}, nil)

	server := &SageMakerMlflowTrackingServer{
		svc:  mockSvc,
		Name: ptr.String("server-1"),
	}

	a.Nil(server.Remove(context.TODO()))
	a.Equal(1, server.deleteAttempts)
}

func Test_Mock_SageMakerMlflowTrackingServer_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	mockSvc.EXPECT().
		DeleteMlflowTrackingServer(gomock.Any(), gomock.Any()).
		Return(nil, &smithy.OperationError{
			ServiceID:     "SageMaker",
			OperationName: "DeleteMlflowTrackingServer",
			Err:           &sagemakertypes.ResourceNotFound{Message: ptr.String("not found")},
		})

	server := &SageMakerMlflowTrackingServer{
		svc:  mockSvc,
		Name: ptr.String("server-1"),
	}

	a.Nil(server.Remove(context.TODO()))
	a.Equal(0, server.deleteAttempts)
}

func Test_Mock_SageMakerMlflowTrackingServer_RemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	// Only a ValidationException looks up the status; any other error is returned without further calls.
	deleteErr := &smithy.GenericAPIError{Code: "ThrottlingException", Message: "slow down"}
	mockSvc.EXPECT().
		DeleteMlflowTrackingServer(gomock.Any(), gomock.Any()).
		Return(nil, deleteErr)

	server := &SageMakerMlflowTrackingServer{
		svc:  mockSvc,
		Name: ptr.String("server-1"),
	}

	err := server.Remove(context.TODO())
	a.ErrorIs(err, deleteErr)
	a.Equal(0, server.deleteAttempts)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
}

// A delete that SageMaker accepts but that keeps ending in DeleteFailed is started at most
// sageMakerMlflowMaxDeleteAttempts times, after which the item fails so the run can end.
func Test_Mock_SageMakerMlflowTrackingServer_RemoveAttemptsCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	server := &SageMakerMlflowTrackingServer{
		svc:  mockSvc,
		Name: ptr.String("server-1"),
	}

	deleteFailed := &sagemaker.DescribeMlflowTrackingServerOutput{
		TrackingServerStatus: sagemakertypes.TrackingServerStatusDeleteFailed,
	}

	var hold liberrors.ErrHoldResource
	var wait liberrors.ErrWaitResource

	// Each round is a Failed item in one libnuke pass: Remove, then HandleWait.
	for range sageMakerMlflowMaxDeleteAttempts {
		gomock.InOrder(
			mockSvc.EXPECT().
				DeleteMlflowTrackingServer(gomock.Any(), gomock.Any()).
				Return(&sagemaker.DeleteMlflowTrackingServerOutput{}, nil),
			mockSvc.EXPECT().
				DescribeMlflowTrackingServer(gomock.Any(), gomock.Any()).
				Return(deleteFailed, nil),
		)

		a.NoError(server.Remove(context.TODO()))

		err := server.HandleWait(context.TODO())
		a.Error(err)
		a.False(errors.As(err, &wait))
	}

	// No further delete is started: DeleteMlflowTrackingServer has no expectation left.
	mockSvc.EXPECT().
		DescribeMlflowTrackingServer(gomock.Any(), gomock.Any()).
		Return(deleteFailed, nil)

	capMsg := fmt.Sprintf("did not complete after %d attempts", sageMakerMlflowMaxDeleteAttempts)

	capErr := server.Remove(context.TODO())
	a.ErrorContains(capErr, capMsg)
	a.False(errors.As(capErr, &hold))

	// HandleWait's error becomes the item's reason, so it must carry the cap.
	err := server.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.ErrorContains(err, capMsg)
	a.ErrorContains(err, "DeleteFailed")
	a.False(errors.As(err, &wait))
}

// A Failed item gets Remove and then HandleWait in one libnuke pass, and HandleWait's error replaces the
// item's reason. When the delete itself failed, its error must reach the report, not just the status.
func Test_Mock_SageMakerMlflowTrackingServer_HandleWaitReportsRemoveError(t *testing.T) {
	statuses := []sagemakertypes.TrackingServerStatus{
		sagemakertypes.TrackingServerStatusCreated,
		sagemakertypes.TrackingServerStatusDeleteFailed,
	}

	for _, status := range statuses {
		t.Run(string(status), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteMlflowTrackingServer(gomock.Any(), gomock.Any()).
					Return(nil, testSMTrackingServerAccessDenied),
				mockSvc.EXPECT().
					DescribeMlflowTrackingServer(gomock.Any(), gomock.Any()).
					Return(&sagemaker.DescribeMlflowTrackingServerOutput{TrackingServerStatus: status}, nil),
			)

			server := &SageMakerMlflowTrackingServer{
				svc:  mockSvc,
				Name: ptr.String("server-1"),
			}

			a.ErrorIs(server.Remove(context.TODO()), testSMTrackingServerAccessDenied)

			err := server.HandleWait(context.TODO())
			a.ErrorIs(err, testSMTrackingServerAccessDenied)
			a.ErrorContains(err, "AccessDeniedException")
			a.ErrorContains(err, "status is "+string(status))

			var apiErr smithy.APIError
			a.True(errors.As(err, &apiErr))

			var wait liberrors.ErrWaitResource
			a.False(errors.As(err, &wait))
		})
	}
}

// Once a later Remove is accepted or holds, an earlier failure is no longer the cause and isn't reported.
func Test_Mock_SageMakerMlflowTrackingServer_HandleWaitClearsRemoveError(t *testing.T) {
	cases := []struct {
		name      string
		deleteErr error
		describes []sagemakertypes.TrackingServerStatus
	}{
		{
			name:      "accepted",
			describes: []sagemakertypes.TrackingServerStatus{sagemakertypes.TrackingServerStatusCreated},
		},
		{
			name:      "hold",
			deleteErr: testSMTrackingServerRejected,
			describes: []sagemakertypes.TrackingServerStatus{
				sagemakertypes.TrackingServerStatusCreating,
				sagemakertypes.TrackingServerStatusCreated,
			},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

			first := mockSvc.EXPECT().
				DeleteMlflowTrackingServer(gomock.Any(), gomock.Any()).
				Return(nil, testSMTrackingServerAccessDenied)
			prev := mockSvc.EXPECT().
				DeleteMlflowTrackingServer(gomock.Any(), gomock.Any()).
				Return(nil, c.deleteErr).
				After(first)
			for _, status := range c.describes {
				prev = mockSvc.EXPECT().
					DescribeMlflowTrackingServer(gomock.Any(), gomock.Any()).
					Return(&sagemaker.DescribeMlflowTrackingServerOutput{TrackingServerStatus: status}, nil).
					After(prev)
			}

			server := &SageMakerMlflowTrackingServer{
				svc:  mockSvc,
				Name: ptr.String("server-1"),
			}

			a.ErrorIs(server.Remove(context.TODO()), testSMTrackingServerAccessDenied)

			var hold liberrors.ErrHoldResource
			err := server.Remove(context.TODO())
			if c.deleteErr == nil {
				a.NoError(err)
			} else {
				a.True(errors.As(err, &hold))
			}

			err = server.HandleWait(context.TODO())
			a.NotErrorIs(err, testSMTrackingServerAccessDenied)
			a.ErrorContains(err, "tracking server is not being deleted, status is Created")
		})
	}
}

func Test_Mock_SageMakerMlflowTrackingServer_RemoveRejected(t *testing.T) {
	cases := []struct {
		name        string
		describeErr error
		wantNil     bool
	}{
		{
			name: "gone",
			describeErr: &smithy.OperationError{
				ServiceID:     "SageMaker",
				OperationName: "DescribeMlflowTrackingServer",
				Err:           &sagemakertypes.ResourceNotFound{Message: ptr.String("not found")},
			},
			wantNil: true,
		},
		{
			name:        "describe error",
			describeErr: &smithy.GenericAPIError{Code: "ThrottlingException", Message: "slow down"},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteMlflowTrackingServer(gomock.Any(), gomock.Any()).
					Return(nil, testSMTrackingServerRejected),
				mockSvc.EXPECT().
					DescribeMlflowTrackingServer(gomock.Any(), gomock.Eq(&sagemaker.DescribeMlflowTrackingServerInput{
						TrackingServerName: ptr.String("server-1"),
					})).
					Return(nil, c.describeErr),
			)

			server := &SageMakerMlflowTrackingServer{
				svc:  mockSvc,
				Name: ptr.String("server-1"),
			}

			err := server.Remove(context.TODO())

			if c.wantNil {
				a.Nil(err)
				return
			}

			// The delete's own error is reported, not the failed lookup.
			var hold liberrors.ErrHoldResource
			a.ErrorIs(err, testSMTrackingServerRejected)
			a.False(errors.As(err, &hold))
		})
	}
}

func Test_Mock_SageMakerMlflowTrackingServer_HandleWait(t *testing.T) {
	describeErr := &smithy.GenericAPIError{Code: "ThrottlingException", Message: "slow down"}

	cases := []struct {
		name        string
		describeErr error
		wantNil     bool
	}{
		{
			name: "gone",
			describeErr: &smithy.OperationError{
				ServiceID:     "SageMaker",
				OperationName: "DescribeMlflowTrackingServer",
				Err:           &sagemakertypes.ResourceNotFound{Message: ptr.String("not found")},
			},
			wantNil: true,
		},
		{
			name:        "describe error",
			describeErr: describeErr,
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

			mockSvc.EXPECT().
				DescribeMlflowTrackingServer(gomock.Any(), gomock.Eq(&sagemaker.DescribeMlflowTrackingServerInput{
					TrackingServerName: ptr.String("server-1"),
				})).
				Return(nil, c.describeErr)

			server := &SageMakerMlflowTrackingServer{
				svc:  mockSvc,
				Name: ptr.String("server-1"),
			}

			err := server.HandleWait(context.TODO())

			if c.wantNil {
				a.Nil(err)
				return
			}

			// The cause ends up as the item's reason, so it must be passed through.
			var wait liberrors.ErrWaitResource
			a.ErrorIs(err, c.describeErr)
			a.False(errors.As(err, &wait))
		})
	}
}

// Test_Mock_SageMakerMlflowTrackingServer_StatusMatrix pins, for every status and maintenance status, whether
// Remove holds after a rejected delete and whether HandleWait waits. A Failed item gets both in one pass.
// Waiting on a status that never changes on its own would stall a run with unlimited waits, because
// Remove is never called again for a waiting item.
func Test_Mock_SageMakerMlflowTrackingServer_StatusMatrix(t *testing.T) {
	transitions := map[sagemakertypes.TrackingServerStatus]bool{
		sagemakertypes.TrackingServerStatusCreating:              true,
		sagemakertypes.TrackingServerStatusUpdating:              true,
		sagemakertypes.TrackingServerStatusStarting:              true,
		sagemakertypes.TrackingServerStatusStopping:              true,
		sagemakertypes.TrackingServerStatusMaintenanceInProgress: true,
	}

	// A status a newer SDK might add must fall back to a plain error, so the delete is retried.
	statuses := append(sagemakertypes.TrackingServerStatus("").Values(), "Unknown")
	maintenanceStatuses := append([]sagemakertypes.TrackingServerMaintenanceStatus{""},
		sagemakertypes.TrackingServerMaintenanceStatus("").Values()...)

	for _, maintenance := range maintenanceStatuses {
		for _, status := range statuses {
			name := string(maintenance)
			if name == "" {
				name = "NoMaintenance"
			}

			t.Run(string(status)+"_"+name, func(t *testing.T) {
				a := assert.New(t)
				ctrl := gomock.NewController(t)
				defer ctrl.Finish()

				mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)
				describe := &sagemaker.DescribeMlflowTrackingServerOutput{
					TrackingServerStatus:            status,
					TrackingServerMaintenanceStatus: maintenance,
				}

				gomock.InOrder(
					mockSvc.EXPECT().
						DeleteMlflowTrackingServer(gomock.Any(), gomock.Any()).
						Return(nil, testSMTrackingServerRejected),
					mockSvc.EXPECT().
						DescribeMlflowTrackingServer(gomock.Any(), gomock.Any()).
						Return(describe, nil).
						Times(2),
				)

				server := &SageMakerMlflowTrackingServer{
					svc:  mockSvc,
					Name: ptr.String("server-1"),
				}

				removeErr := server.Remove(context.TODO())
				waitErr := server.HandleWait(context.TODO())

				var hold liberrors.ErrHoldResource
				var wait liberrors.ErrWaitResource
				switch {
				case status == sagemakertypes.TrackingServerStatusDeleting:
					a.Nil(removeErr)
					a.True(errors.As(waitErr, &wait))
				case transitions[status],
					maintenance == sagemakertypes.TrackingServerMaintenanceStatusMaintenanceInProgress:
					a.True(errors.As(removeErr, &hold))
					a.True(errors.As(waitErr, &wait))
				default:
					// A settled server must fail, so its delete is retried, rather than wait forever.
					a.ErrorIs(removeErr, testSMTrackingServerRejected)
					a.False(errors.As(removeErr, &hold))
					a.ErrorIs(waitErr, testSMTrackingServerRejected)
					a.ErrorContains(waitErr, "status is "+string(status))
					a.False(errors.As(waitErr, &wait))
				}
			})
		}
	}
}
