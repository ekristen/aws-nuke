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
	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const (
	testSMMlflowAppARN1 = "arn:aws:sagemaker:us-east-2:012345678901:mlflow-app/app-abcdef123456"
	testSMMlflowAppARN2 = "arn:aws:sagemaker:us-east-2:012345678901:mlflow-app/app-123456abcdef"
)

// testSMMlflowAppRejected is how SageMaker rejects a delete of an app in an undeletable state, wrapped the
// way the SDK client returns it.
var testSMMlflowAppRejected = &smithy.OperationError{
	ServiceID:     "SageMaker",
	OperationName: "DeleteMlflowApp",
	Err: &smithy.GenericAPIError{
		Code:    "ValidationException",
		Message: "cannot be deleted in its current state",
	},
}

// testSMMlflowAppAccessDenied is a delete that fails for a reason other than the app's state, wrapped the
// way the SDK client returns it.
var testSMMlflowAppAccessDenied = &smithy.OperationError{
	ServiceID:     "SageMaker",
	OperationName: "DeleteMlflowApp",
	Err: &smithy.GenericAPIError{
		Code:    "AccessDeniedException",
		Message: "denied",
	},
}

// sageMakerMlflowAppUnsupportedOpts are lister options for a region MLflow Apps aren't in.
var sageMakerMlflowAppUnsupportedOpts = &nuke.ListerOpts{
	Region: &nuke.Region{
		Name: "ap-east-1",
	},
	AccountID: testListerOpts.AccountID,
	Logger:    testListerOpts.Logger,
}

func Test_Mock_SageMakerMlflowApp_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	modified := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListMlflowApps(gomock.Any(), gomock.Eq(&sagemaker.ListMlflowAppsInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&sagemaker.ListMlflowAppsOutput{
				Summaries: []sagemakertypes.MlflowAppSummary{
					{
						Name:             ptr.String("app-1"),
						Arn:              ptr.String(testSMMlflowAppARN1),
						Status:           sagemakertypes.MlflowAppStatusCreated,
						MlflowVersion:    ptr.String("3.16.0"),
						CreationTime:     &created,
						LastModifiedTime: &modified,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTags(gomock.Any(), gomock.Eq(&sagemaker.ListTagsInput{
				ResourceArn: ptr.String(testSMMlflowAppARN1),
			})).
			Return(&sagemaker.ListTagsOutput{
				Tags: []sagemakertypes.Tag{
					{Key: ptr.String("env"), Value: ptr.String("test")},
				},
			}, nil),
		mockSvc.EXPECT().
			ListMlflowApps(gomock.Any(), gomock.Eq(&sagemaker.ListMlflowAppsInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&sagemaker.ListMlflowAppsOutput{
				Summaries: []sagemakertypes.MlflowAppSummary{
					{
						// A deleted app is still listed; Filter skips it.
						Name:   ptr.String("app-2"),
						Arn:    ptr.String(testSMMlflowAppARN2),
						Status: sagemakertypes.MlflowAppStatusDeleted,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTags(gomock.Any(), gomock.Eq(&sagemaker.ListTagsInput{
				ResourceArn: ptr.String(testSMMlflowAppARN2),
			})).
			Return(&sagemaker.ListTagsOutput{}, nil),
	)

	lister := &SageMakerMlflowAppLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*SageMakerMlflowApp)
	a.Equal("app-1", *first.Name)
	a.Equal(testSMMlflowAppARN1, *first.ARN)
	a.Equal(sagemakertypes.MlflowAppStatusCreated, first.Status)
	a.Equal("3.16.0", *first.MlflowVersion)
	a.Equal(created, *first.CreationTime)
	a.Equal(modified, *first.LastModifiedTime)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	second := resources[1].(*SageMakerMlflowApp)
	a.Equal("app-2", *second.Name)
	a.Equal(testSMMlflowAppARN2, *second.ARN)
	a.Equal(sagemakertypes.MlflowAppStatusDeleted, second.Status)
	a.Empty(second.Tags)
}

func Test_Mock_SageMakerMlflowApp_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	lister := &SageMakerMlflowAppLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), sageMakerMlflowAppUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_SageMakerMlflowApp_ListUnknownOperation(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	mockSvc.EXPECT().
		ListMlflowApps(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, &smithy.GenericAPIError{
			Code:    "UnknownOperationException",
			Message: "operation not supported",
		})

	lister := &SageMakerMlflowAppLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.True(errors.As(err, &skip))
}

func Test_Mock_SageMakerMlflowApp_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	mockSvc.EXPECT().
		ListMlflowApps(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&sagemaker.ListMlflowAppsOutput{
			Summaries: []sagemakertypes.MlflowAppSummary{
				{
					Name: ptr.String("app-1"),
					Arn:  ptr.String(testSMMlflowAppARN1),
				},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTags(gomock.Any(), gomock.Any()).
		Return(nil, &smithy.GenericAPIError{Code: "AccessDeniedException", Message: "denied"})

	lister := &SageMakerMlflowAppLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	app := resources[0].(*SageMakerMlflowApp)
	a.Equal("app-1", *app.Name)
	a.Nil(app.Tags)
}

func Test_Mock_SageMakerMlflowApp_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	listErr := &smithy.GenericAPIError{Code: "AccessDeniedException", Message: "denied"}
	mockSvc.EXPECT().
		ListMlflowApps(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &SageMakerMlflowAppLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_SageMakerMlflowApp_IsSupportedRegion(t *testing.T) {
	lister := &SageMakerMlflowAppLister{}

	// Every region MLflow Apps are in must be listed, or apps there would be skipped silently.
	supported := []string{
		"us-east-1", "us-east-2", "us-west-1", "us-west-2",
		"ap-south-1", "ap-northeast-1", "ap-northeast-2", "ap-southeast-1", "ap-southeast-2",
		"ca-central-1",
		"eu-central-1", "eu-west-1", "eu-west-2", "eu-west-3", "eu-north-1",
		"sa-east-1",
	}
	for _, region := range supported {
		assert.True(t, lister.IsSupportedRegion(region), region)
	}

	unsupported := []string{
		"ap-east-1", "ap-northeast-3", "ap-south-2", "ap-southeast-3", "ca-west-1", "eu-central-2", "eu-south-1",
		"me-central-1", "af-south-1", "il-central-1", "us-gov-west-1", "cn-north-1", "global", "",
	}
	for _, region := range unsupported {
		assert.False(t, lister.IsSupportedRegion(region), region)
	}
}

func Test_Mock_SageMakerMlflowApp_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	modified := created.Add(time.Hour)
	app := &SageMakerMlflowApp{
		Name:             ptr.String("app-1"),
		ARN:              ptr.String(testSMMlflowAppARN1),
		Status:           sagemakertypes.MlflowAppStatusCreated,
		MlflowVersion:    ptr.String("3.16.0"),
		CreationTime:     &created,
		LastModifiedTime: &modified,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := app.Properties()

	a.Equal("app-1", props.Get("Name"))
	a.Equal(testSMMlflowAppARN1, props.Get("ARN"))
	a.Equal("Created", props.Get("Status"))
	a.Equal("3.16.0", props.Get("MlflowVersion"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreationTime"))
	a.Equal(modified.Format(time.RFC3339), props.Get("LastModifiedTime"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("app-1", app.String())
}

func Test_Mock_SageMakerMlflowApp_Filter(t *testing.T) {
	for _, status := range sagemakertypes.MlflowAppStatus("").Values() {
		t.Run(string(status), func(t *testing.T) {
			app := &SageMakerMlflowApp{
				Name:   ptr.String("app-1"),
				Status: status,
			}

			err := app.Filter()
			if status == sagemakertypes.MlflowAppStatusDeleted || status == sagemakertypes.MlflowAppStatusDeleting {
				assert.Error(t, err)
			} else {
				assert.NoError(t, err)
			}
		})
	}
}

func Test_Mock_SageMakerMlflowApp_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	mockSvc.EXPECT().
		DeleteMlflowApp(gomock.Any(), gomock.Eq(&sagemaker.DeleteMlflowAppInput{
			Arn: ptr.String(testSMMlflowAppARN1),
		})).
		Return(&sagemaker.DeleteMlflowAppOutput{Arn: ptr.String(testSMMlflowAppARN1)}, nil)

	app := &SageMakerMlflowApp{
		svc:  mockSvc,
		Name: ptr.String("app-1"),
		ARN:  ptr.String(testSMMlflowAppARN1),
	}

	a.Nil(app.Remove(context.TODO()))
	a.Equal(1, app.deleteAttempts)
}

func Test_Mock_SageMakerMlflowApp_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	mockSvc.EXPECT().
		DeleteMlflowApp(gomock.Any(), gomock.Any()).
		Return(nil, &smithy.OperationError{
			ServiceID:     "SageMaker",
			OperationName: "DeleteMlflowApp",
			Err:           &sagemakertypes.ResourceNotFound{Message: ptr.String("not found")},
		})

	app := &SageMakerMlflowApp{
		svc:  mockSvc,
		Name: ptr.String("app-1"),
		ARN:  ptr.String(testSMMlflowAppARN1),
	}

	a.Nil(app.Remove(context.TODO()))
	a.Equal(0, app.deleteAttempts)
}

func Test_Mock_SageMakerMlflowApp_RemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	// Only a ValidationException looks up the status; any other error is returned without further calls.
	deleteErr := &smithy.GenericAPIError{Code: "ThrottlingException", Message: "slow down"}
	mockSvc.EXPECT().
		DeleteMlflowApp(gomock.Any(), gomock.Any()).
		Return(nil, deleteErr)

	app := &SageMakerMlflowApp{
		svc:  mockSvc,
		Name: ptr.String("app-1"),
		ARN:  ptr.String(testSMMlflowAppARN1),
	}

	err := app.Remove(context.TODO())
	a.ErrorIs(err, deleteErr)
	a.Equal(0, app.deleteAttempts)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
}

// A delete that SageMaker accepts but that keeps ending in DeleteFailed is started at most
// sageMakerMlflowMaxDeleteAttempts times, after which the item fails so the run can end.
func Test_Mock_SageMakerMlflowApp_RemoveAttemptsCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

	app := &SageMakerMlflowApp{
		svc:  mockSvc,
		Name: ptr.String("app-1"),
		ARN:  ptr.String(testSMMlflowAppARN1),
	}

	deleteFailed := &sagemaker.DescribeMlflowAppOutput{Status: sagemakertypes.MlflowAppStatusDeleteFailed}

	var hold liberrors.ErrHoldResource
	var wait liberrors.ErrWaitResource

	// Each round is a Failed item in one libnuke pass: Remove, then HandleWait.
	for range sageMakerMlflowMaxDeleteAttempts {
		gomock.InOrder(
			mockSvc.EXPECT().
				DeleteMlflowApp(gomock.Any(), gomock.Any()).
				Return(&sagemaker.DeleteMlflowAppOutput{}, nil),
			mockSvc.EXPECT().
				DescribeMlflowApp(gomock.Any(), gomock.Any()).
				Return(deleteFailed, nil),
		)

		a.NoError(app.Remove(context.TODO()))

		err := app.HandleWait(context.TODO())
		a.Error(err)
		a.False(errors.As(err, &wait))
	}

	// No further delete is started: DeleteMlflowApp has no expectation left.
	mockSvc.EXPECT().
		DescribeMlflowApp(gomock.Any(), gomock.Any()).
		Return(deleteFailed, nil)

	capMsg := fmt.Sprintf("did not complete after %d attempts", sageMakerMlflowMaxDeleteAttempts)

	capErr := app.Remove(context.TODO())
	a.ErrorContains(capErr, capMsg)
	a.False(errors.As(capErr, &hold))

	// HandleWait's error becomes the item's reason, so it must carry the cap.
	err := app.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.ErrorContains(err, capMsg)
	a.ErrorContains(err, "DeleteFailed")
	a.False(errors.As(err, &wait))
}

// A Failed item gets Remove and then HandleWait in one libnuke pass, and HandleWait's error replaces the
// item's reason. When the delete itself failed, its error must reach the report, not just the status.
func Test_Mock_SageMakerMlflowApp_HandleWaitReportsRemoveError(t *testing.T) {
	statuses := []sagemakertypes.MlflowAppStatus{
		sagemakertypes.MlflowAppStatusCreated,
		sagemakertypes.MlflowAppStatusDeleteFailed,
	}

	for _, status := range statuses {
		t.Run(string(status), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_sagemakerv2.NewMockSageMakerAPI(ctrl)

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteMlflowApp(gomock.Any(), gomock.Any()).
					Return(nil, testSMMlflowAppAccessDenied),
				mockSvc.EXPECT().
					DescribeMlflowApp(gomock.Any(), gomock.Any()).
					Return(&sagemaker.DescribeMlflowAppOutput{Status: status}, nil),
			)

			app := &SageMakerMlflowApp{
				svc:  mockSvc,
				Name: ptr.String("app-1"),
				ARN:  ptr.String(testSMMlflowAppARN1),
			}

			a.ErrorIs(app.Remove(context.TODO()), testSMMlflowAppAccessDenied)

			err := app.HandleWait(context.TODO())
			a.ErrorIs(err, testSMMlflowAppAccessDenied)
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
func Test_Mock_SageMakerMlflowApp_HandleWaitClearsRemoveError(t *testing.T) {
	cases := []struct {
		name      string
		deleteErr error
		describes []sagemakertypes.MlflowAppStatus
	}{
		{
			name:      "accepted",
			describes: []sagemakertypes.MlflowAppStatus{sagemakertypes.MlflowAppStatusCreated},
		},
		{
			name:      "hold",
			deleteErr: testSMMlflowAppRejected,
			describes: []sagemakertypes.MlflowAppStatus{
				sagemakertypes.MlflowAppStatusCreating,
				sagemakertypes.MlflowAppStatusCreated,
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
				DeleteMlflowApp(gomock.Any(), gomock.Any()).
				Return(nil, testSMMlflowAppAccessDenied)
			prev := mockSvc.EXPECT().
				DeleteMlflowApp(gomock.Any(), gomock.Any()).
				Return(nil, c.deleteErr).
				After(first)
			for _, status := range c.describes {
				prev = mockSvc.EXPECT().
					DescribeMlflowApp(gomock.Any(), gomock.Any()).
					Return(&sagemaker.DescribeMlflowAppOutput{Status: status}, nil).
					After(prev)
			}

			app := &SageMakerMlflowApp{
				svc:  mockSvc,
				Name: ptr.String("app-1"),
				ARN:  ptr.String(testSMMlflowAppARN1),
			}

			a.ErrorIs(app.Remove(context.TODO()), testSMMlflowAppAccessDenied)

			var hold liberrors.ErrHoldResource
			err := app.Remove(context.TODO())
			if c.deleteErr == nil {
				a.NoError(err)
			} else {
				a.True(errors.As(err, &hold))
			}

			err = app.HandleWait(context.TODO())
			a.NotErrorIs(err, testSMMlflowAppAccessDenied)
			a.ErrorContains(err, "MLflow App is not being deleted, status is Created")
		})
	}
}

func Test_Mock_SageMakerMlflowApp_RemoveRejected(t *testing.T) {
	cases := []struct {
		name        string
		describeErr error
		wantNil     bool
	}{
		{
			name: "gone",
			describeErr: &smithy.OperationError{
				ServiceID:     "SageMaker",
				OperationName: "DescribeMlflowApp",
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
					DeleteMlflowApp(gomock.Any(), gomock.Any()).
					Return(nil, testSMMlflowAppRejected),
				mockSvc.EXPECT().
					DescribeMlflowApp(gomock.Any(), gomock.Eq(&sagemaker.DescribeMlflowAppInput{
						Arn: ptr.String(testSMMlflowAppARN1),
					})).
					Return(nil, c.describeErr),
			)

			app := &SageMakerMlflowApp{
				svc:  mockSvc,
				Name: ptr.String("app-1"),
				ARN:  ptr.String(testSMMlflowAppARN1),
			}

			err := app.Remove(context.TODO())

			if c.wantNil {
				a.Nil(err)
				return
			}

			// The delete's own error is reported, not the failed lookup.
			var hold liberrors.ErrHoldResource
			a.ErrorIs(err, testSMMlflowAppRejected)
			a.False(errors.As(err, &hold))
		})
	}
}

func Test_Mock_SageMakerMlflowApp_HandleWait(t *testing.T) {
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
				OperationName: "DescribeMlflowApp",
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
				DescribeMlflowApp(gomock.Any(), gomock.Eq(&sagemaker.DescribeMlflowAppInput{
					Arn: ptr.String(testSMMlflowAppARN1),
				})).
				Return(nil, c.describeErr)

			app := &SageMakerMlflowApp{
				svc:  mockSvc,
				Name: ptr.String("app-1"),
				ARN:  ptr.String(testSMMlflowAppARN1),
			}

			err := app.HandleWait(context.TODO())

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

// Test_Mock_SageMakerMlflowApp_StatusMatrix pins, for every status and maintenance status, whether Remove
// holds after a rejected delete and whether HandleWait waits. A Failed item gets both in one pass. Waiting
// on a status that never changes on its own would stall a run with unlimited waits, because Remove is
// never called again for a waiting item.
func Test_Mock_SageMakerMlflowApp_StatusMatrix(t *testing.T) {
	// A status a newer SDK might add must fall back to a plain error, so the delete is retried.
	statuses := append(sagemakertypes.MlflowAppStatus("").Values(), "Unknown")
	maintenanceStatuses := append([]sagemakertypes.MaintenanceStatus{""},
		sagemakertypes.MaintenanceStatus("").Values()...)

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
				describe := &sagemaker.DescribeMlflowAppOutput{
					Status:            status,
					MaintenanceStatus: maintenance,
				}

				gomock.InOrder(
					mockSvc.EXPECT().
						DeleteMlflowApp(gomock.Any(), gomock.Any()).
						Return(nil, testSMMlflowAppRejected),
					mockSvc.EXPECT().
						DescribeMlflowApp(gomock.Any(), gomock.Any()).
						Return(describe, nil).
						Times(2),
				)

				app := &SageMakerMlflowApp{
					svc:  mockSvc,
					Name: ptr.String("app-1"),
					ARN:  ptr.String(testSMMlflowAppARN1),
				}

				removeErr := app.Remove(context.TODO())
				waitErr := app.HandleWait(context.TODO())

				var hold liberrors.ErrHoldResource
				var wait liberrors.ErrWaitResource
				switch {
				case status == sagemakertypes.MlflowAppStatusDeleted:
					a.Nil(removeErr)
					a.Nil(waitErr)
				case status == sagemakertypes.MlflowAppStatusDeleting:
					a.Nil(removeErr)
					a.True(errors.As(waitErr, &wait))
				case status == sagemakertypes.MlflowAppStatusCreating, status == sagemakertypes.MlflowAppStatusUpdating,
					maintenance == sagemakertypes.MaintenanceStatusMaintenanceInProgress:
					a.True(errors.As(removeErr, &hold))
					a.True(errors.As(waitErr, &wait))
				default:
					// A settled app must fail, so its delete is retried, rather than wait forever.
					a.ErrorIs(removeErr, testSMMlflowAppRejected)
					a.False(errors.As(removeErr, &hold))
					a.ErrorIs(waitErr, testSMMlflowAppRejected)
					a.ErrorContains(waitErr, "status is "+string(status))
					a.False(errors.As(waitErr, &wait))
				}
			})
		}
	}
}
