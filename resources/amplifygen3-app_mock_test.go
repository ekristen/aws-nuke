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

	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"
	amplifygen3types "github.com/aws/aws-sdk-go-v2/service/amplifygen3/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_amplifygen3"
)

const (
	testAG3AppARN1 = "arn:aws:amplifygen3:us-east-2:012345678901:app/app-1"
	testAG3AppARN2 = "arn:aws:amplifygen3:us-east-2:012345678901:app/app-2"
)

func Test_Mock_AmplifyGen3App_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListApps(gomock.Any(), gomock.Eq(&amplifygen3.ListAppsInput{
				MaxResults: ptr.Int32(50),
			}), gomock.Any()).
			Return(&amplifygen3.ListAppsOutput{
				Apps: []amplifygen3types.AppSummary{
					{
						AppName:   ptr.String("app-1"),
						AppArn:    ptr.String(testAG3AppARN1),
						CreatedAt: &created,
						UpdatedAt: &updated,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&amplifygen3.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAG3AppARN1),
			})).
			Return(&amplifygen3.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListApps(gomock.Any(), gomock.Eq(&amplifygen3.ListAppsInput{
				MaxResults: ptr.Int32(50),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&amplifygen3.ListAppsOutput{
				Apps: []amplifygen3types.AppSummary{
					{
						AppName:   ptr.String("app-2"),
						AppArn:    ptr.String(testAG3AppARN2),
						CreatedAt: &created,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&amplifygen3.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAG3AppARN2),
			})).
			Return(&amplifygen3.ListTagsForResourceOutput{
				Tags: map[string]string{},
			}, nil),
	)

	lister := &AmplifyGen3AppLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*AmplifyGen3App)
	a.Equal("app-1", *first.Name)
	a.Equal(testAG3AppARN1, *first.ARN)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	second := resources[1].(*AmplifyGen3App)
	a.Equal("app-2", *second.Name)
	a.Equal(testAG3AppARN2, *second.ARN)
	a.Nil(second.UpdatedAt)
	a.Empty(second.Tags)
}

func Test_Mock_AmplifyGen3App_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	lister := &AmplifyGen3AppLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), amplifyGen3UnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AmplifyGen3App_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		ListApps(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&amplifygen3.ListAppsOutput{
			Apps: []amplifygen3types.AppSummary{
				{AppName: ptr.String("app-1"), AppArn: ptr.String(testAG3AppARN1)},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testAG3AccessDenied("ListTagsForResource"))

	lister := &AmplifyGen3AppLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	app := resources[0].(*AmplifyGen3App)
	a.Equal("app-1", *app.Name)
	a.Nil(app.Tags)
}

func Test_Mock_AmplifyGen3App_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	listErr := testAG3AccessDenied("ListApps")
	mockSvc.EXPECT().
		ListApps(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AmplifyGen3AppLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	// Only a region guard skips quietly; any other failure stays visible.
	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_AmplifyGen3App_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	app := &AmplifyGen3App{
		Name:      ptr.String("app-1"),
		ARN:       ptr.String(testAG3AppARN1),
		CreatedAt: &created,
		UpdatedAt: &created,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := app.Properties()

	a.Equal("app-1", props.Get("Name"))
	a.Equal(testAG3AppARN1, props.Get("ARN"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(created.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("app-1", app.String())
	a.Equal("", (&AmplifyGen3App{}).String())
}

func Test_Mock_AmplifyGen3App_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteApp(gomock.Any(), gomock.Eq(&amplifygen3.DeleteAppInput{
			AppName: ptr.String("app-1"),
		})).
		Return(&amplifygen3.DeleteAppOutput{}, nil)

	app := &AmplifyGen3App{
		svc:        mockSvc,
		Name:       ptr.String("app-1"),
		waitChecks: 5,
	}

	a.Nil(app.Remove(context.TODO()))
	a.Equal(1, app.deleteAttempts)
	a.Equal(0, app.waitChecks)
}

func Test_Mock_AmplifyGen3App_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteApp(gomock.Any(), gomock.Any()).
		Return(nil, testAG3NotFound("DeleteApp"))

	app := &AmplifyGen3App{
		svc:  mockSvc,
		Name: ptr.String("app-1"),
	}

	a.Nil(app.Remove(context.TODO()))
	a.Equal(0, app.deleteAttempts)
}

func Test_Mock_AmplifyGen3App_RemoveError(t *testing.T) {
	for _, deleteErr := range []error{
		testAG3Conflict("DeleteApp"),
		testAG3Throttled("DeleteApp"),
	} {
		t.Run(deleteErr.Error(), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			mockSvc.EXPECT().
				DeleteApp(gomock.Any(), gomock.Any()).
				Return(nil, deleteErr)

			app := &AmplifyGen3App{
				svc:  mockSvc,
				Name: ptr.String("app-1"),
			}

			err := app.Remove(context.TODO())
			a.ErrorIs(err, deleteErr)
			a.Equal(0, app.deleteAttempts)

			var hold liberrors.ErrHoldResource
			a.False(errors.As(err, &hold))
		})
	}
}

func Test_Mock_AmplifyGen3App_HandleWait(t *testing.T) {
	getErr := testAG3Throttled("GetApp")

	cases := []struct {
		name    string
		getErr  error
		wantNil bool
	}{
		{name: "gone", getErr: testAG3NotFound("GetApp"), wantNil: true},
		{name: "get error", getErr: getErr},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			mockSvc.EXPECT().
				GetApp(gomock.Any(), gomock.Eq(&amplifygen3.GetAppInput{
					AppName: ptr.String("app-1"),
				})).
				Return(nil, c.getErr)

			app := &AmplifyGen3App{
				svc:  mockSvc,
				Name: ptr.String("app-1"),
			}

			err := app.HandleWait(context.TODO())
			if c.wantNil {
				a.Nil(err)
				return
			}

			// The cause ends up as the item's reason, so it must be passed through.
			var wait liberrors.ErrWaitResource
			a.ErrorIs(err, getErr)
			a.False(errors.As(err, &wait))
		})
	}
}

// The app has no status, so HandleWait waits while it still exists, but only for amplifyGen3MaxWaitChecks
// checks per delete. After that the item fails so the delete is started again.
func Test_Mock_AmplifyGen3App_HandleWaitChecksCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteApp(gomock.Any(), gomock.Any()).
		Return(&amplifygen3.DeleteAppOutput{}, nil)
	mockSvc.EXPECT().
		GetApp(gomock.Any(), gomock.Any()).
		Return(&amplifygen3.GetAppOutput{AppName: ptr.String("app-1")}, nil).
		Times(amplifyGen3MaxWaitChecks + 1)

	app := &AmplifyGen3App{
		svc:  mockSvc,
		Name: ptr.String("app-1"),
	}

	a.NoError(app.Remove(context.TODO()))

	var wait liberrors.ErrWaitResource
	for range amplifyGen3MaxWaitChecks {
		a.True(errors.As(app.HandleWait(context.TODO()), &wait))
	}

	err := app.HandleWait(context.TODO())
	a.Error(err)
	a.False(errors.As(err, &wait))
	a.ErrorContains(err, fmt.Sprintf("app still exists after %d checks", amplifyGen3MaxWaitChecks))
}

// A Failed item gets Remove and then HandleWait in one libnuke pass. When the delete itself failed, nothing is
// being deleted, so HandleWait must report that error instead of waiting.
func Test_Mock_AmplifyGen3App_HandleWaitReportsRemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	conflict := testAG3Conflict("DeleteApp")
	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteApp(gomock.Any(), gomock.Any()).
			Return(nil, conflict),
		mockSvc.EXPECT().
			GetApp(gomock.Any(), gomock.Any()).
			Return(&amplifygen3.GetAppOutput{AppName: ptr.String("app-1")}, nil),
	)

	app := &AmplifyGen3App{
		svc:  mockSvc,
		Name: ptr.String("app-1"),
	}

	a.ErrorIs(app.Remove(context.TODO()), conflict)

	err := app.HandleWait(context.TODO())
	a.ErrorIs(err, conflict)

	var wait liberrors.ErrWaitResource
	a.False(errors.As(err, &wait))
}

// A delete that Amplify accepts but that never completes is started at most amplifyGen3MaxDeleteAttempts
// times, after which Remove and HandleWait return the same error, so the item stays failed and the run ends.
func Test_Mock_AmplifyGen3App_RemoveAttemptsCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	app := &AmplifyGen3App{
		svc:  mockSvc,
		Name: ptr.String("app-1"),
	}

	exists := &amplifygen3.GetAppOutput{AppName: ptr.String("app-1")}

	var hold liberrors.ErrHoldResource
	var wait liberrors.ErrWaitResource

	// Each round is a delete whose checks run out.
	for range amplifyGen3MaxDeleteAttempts {
		gomock.InOrder(
			mockSvc.EXPECT().
				DeleteApp(gomock.Any(), gomock.Any()).
				Return(&amplifygen3.DeleteAppOutput{}, nil),
			mockSvc.EXPECT().
				GetApp(gomock.Any(), gomock.Any()).
				Return(exists, nil),
		)

		a.NoError(app.Remove(context.TODO()))
		a.Equal(0, app.waitChecks)

		app.waitChecks = amplifyGen3MaxWaitChecks
		err := app.HandleWait(context.TODO())
		a.Error(err)
		a.False(errors.As(err, &wait))
	}

	// No further delete is started: DeleteApp has no expectation left.
	mockSvc.EXPECT().
		GetApp(gomock.Any(), gomock.Any()).
		Return(exists, nil)

	capMsg := fmt.Sprintf("did not complete after %d attempts", amplifyGen3MaxDeleteAttempts)

	capErr := app.Remove(context.TODO())
	a.ErrorContains(capErr, capMsg)
	a.False(errors.As(capErr, &hold))

	err := app.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.False(errors.As(err, &wait))
}
