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
	testAG3EnvironmentARNProd    = "arn:aws:amplifygen3:us-east-2:012345678901:app/app-1/environment/production"
	testAG3EnvironmentARNPreview = "arn:aws:amplifygen3:us-east-2:012345678901:app/app-1/environment/preview"
	testAG3EnvironmentARNStaging = "arn:aws:amplifygen3:us-east-2:012345678901:app/app-1/environment/staging"
)

func Test_Mock_AmplifyGen3Environment_List(t *testing.T) {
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
				Apps:      []amplifygen3types.AppSummary{{AppName: ptr.String("app-1")}},
				NextToken: ptr.String("apps-2"),
			}, nil),
		mockSvc.EXPECT().
			ListEnvironments(gomock.Any(), gomock.Eq(&amplifygen3.ListEnvironmentsInput{
				AppName:    ptr.String("app-1"),
				MaxResults: ptr.Int32(50),
			}), gomock.Any()).
			Return(&amplifygen3.ListEnvironmentsOutput{
				Environments: []amplifygen3types.EnvironmentSummary{
					{
						AppName:         ptr.String("app-1"),
						EnvironmentName: ptr.String("production"),
						EnvironmentArn:  ptr.String(testAG3EnvironmentARNProd),
						Type:            amplifygen3types.EnvironmentTypeProduction,
					},
					{
						AppName:         ptr.String("app-1"),
						EnvironmentName: ptr.String("preview"),
						EnvironmentArn:  ptr.String(testAG3EnvironmentARNPreview),
						Type:            amplifygen3types.EnvironmentTypePreview,
					},
				},
				NextToken: ptr.String("envs-2"),
			}, nil),
		mockSvc.EXPECT().
			ListEnvironments(gomock.Any(), gomock.Eq(&amplifygen3.ListEnvironmentsInput{
				AppName:    ptr.String("app-1"),
				MaxResults: ptr.Int32(50),
				NextToken:  ptr.String("envs-2"),
			}), gomock.Any()).
			Return(&amplifygen3.ListEnvironmentsOutput{
				Environments: []amplifygen3types.EnvironmentSummary{
					{
						AppName:         ptr.String("app-1"),
						EnvironmentName: ptr.String("staging"),
						EnvironmentArn:  ptr.String(testAG3EnvironmentARNStaging),
						Type:            amplifygen3types.EnvironmentTypeCustom,
						CreatedAt:       &created,
						UpdatedAt:       &updated,
					},
				},
			}, nil),
		// Only the custom environment has its tags looked up.
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&amplifygen3.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAG3EnvironmentARNStaging),
			})).
			Return(&amplifygen3.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListApps(gomock.Any(), gomock.Eq(&amplifygen3.ListAppsInput{
				MaxResults: ptr.Int32(50),
				NextToken:  ptr.String("apps-2"),
			}), gomock.Any()).
			Return(&amplifygen3.ListAppsOutput{
				Apps: []amplifygen3types.AppSummary{{AppName: ptr.String("app-2")}},
			}, nil),
		// An app deleted after it was listed has no environments left.
		mockSvc.EXPECT().
			ListEnvironments(gomock.Any(), gomock.Eq(&amplifygen3.ListEnvironmentsInput{
				AppName:    ptr.String("app-2"),
				MaxResults: ptr.Int32(50),
			}), gomock.Any()).
			Return(nil, testAG3NotFound("ListEnvironments")),
	)

	lister := &AmplifyGen3EnvironmentLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 3)

	production := resources[0].(*AmplifyGen3Environment)
	a.Equal("app-1", *production.AppName)
	a.Equal("production", *production.Name)
	a.Equal(amplifygen3types.EnvironmentTypeProduction, production.Type)
	a.Nil(production.Tags)
	a.Error(production.Filter())

	preview := resources[1].(*AmplifyGen3Environment)
	a.Equal("preview", *preview.Name)
	a.Error(preview.Filter())

	staging := resources[2].(*AmplifyGen3Environment)
	a.Equal("app-1", *staging.AppName)
	a.Equal("staging", *staging.Name)
	a.Equal(testAG3EnvironmentARNStaging, *staging.ARN)
	a.Equal(amplifygen3types.EnvironmentTypeCustom, staging.Type)
	a.Equal(created, *staging.CreatedAt)
	a.Equal(updated, *staging.UpdatedAt)
	a.Equal(map[string]string{"env": "test"}, staging.Tags)
	a.NoError(staging.Filter())
}

func Test_Mock_AmplifyGen3Environment_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	lister := &AmplifyGen3EnvironmentLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), amplifyGen3UnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AmplifyGen3Environment_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		ListApps(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&amplifygen3.ListAppsOutput{
			Apps: []amplifygen3types.AppSummary{{AppName: ptr.String("app-1")}},
		}, nil)
	mockSvc.EXPECT().
		ListEnvironments(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&amplifygen3.ListEnvironmentsOutput{
			Environments: []amplifygen3types.EnvironmentSummary{
				{
					EnvironmentName: ptr.String("staging"),
					EnvironmentArn:  ptr.String(testAG3EnvironmentARNStaging),
					Type:            amplifygen3types.EnvironmentTypeCustom,
				},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testAG3AccessDenied("ListTagsForResource"))

	lister := &AmplifyGen3EnvironmentLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	environment := resources[0].(*AmplifyGen3Environment)
	a.Equal("app-1", *environment.AppName)
	a.Equal("staging", *environment.Name)
	a.Nil(environment.Tags)
}

func Test_Mock_AmplifyGen3Environment_ListError(t *testing.T) {
	cases := []struct {
		name    string
		appsErr error
		envsErr error
	}{
		{name: "apps", appsErr: testAG3AccessDenied("ListApps")},
		{name: "environments", envsErr: testAG3Throttled("ListEnvironments")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			expected := c.appsErr
			if c.appsErr != nil {
				mockSvc.EXPECT().
					ListApps(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(nil, c.appsErr)
			} else {
				expected = c.envsErr
				mockSvc.EXPECT().
					ListApps(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(&amplifygen3.ListAppsOutput{
						Apps: []amplifygen3types.AppSummary{{AppName: ptr.String("app-1")}},
					}, nil)
				mockSvc.EXPECT().
					ListEnvironments(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(nil, c.envsErr)
			}

			lister := &AmplifyGen3EnvironmentLister{
				svc: mockSvc,
			}

			resources, err := lister.List(context.TODO(), testListerOpts)
			a.ErrorIs(err, expected)
			a.Nil(resources)

			var skip liberrors.ErrSkipRequest
			a.False(errors.As(err, &skip))
		})
	}
}

func Test_Mock_AmplifyGen3Environment_Filter(t *testing.T) {
	// A type a newer SDK might add is kept too, until it is known to be deletable.
	envTypes := append(amplifygen3types.EnvironmentType("").Values(), "UNKNOWN")

	for _, envType := range envTypes {
		t.Run(string(envType), func(t *testing.T) {
			environment := &AmplifyGen3Environment{
				AppName: ptr.String("app-1"),
				Name:    ptr.String("env-1"),
				Type:    envType,
			}

			err := environment.Filter()
			if envType == amplifygen3types.EnvironmentTypeCustom {
				assert.NoError(t, err)
			} else {
				assert.Error(t, err)
			}
		})
	}
}

func Test_Mock_AmplifyGen3Environment_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	environment := &AmplifyGen3Environment{
		AppName:   ptr.String("app-1"),
		Name:      ptr.String("staging"),
		ARN:       ptr.String(testAG3EnvironmentARNStaging),
		Type:      amplifygen3types.EnvironmentTypeCustom,
		CreatedAt: &created,
		UpdatedAt: &created,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := environment.Properties()

	a.Equal("app-1", props.Get("AppName"))
	a.Equal("staging", props.Get("Name"))
	a.Equal(testAG3EnvironmentARNStaging, props.Get("ARN"))
	a.Equal("CUSTOM", props.Get("Type"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(created.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("app-1 -> staging", environment.String())
	a.Equal(" -> ", (&AmplifyGen3Environment{}).String())
}

func Test_Mock_AmplifyGen3Environment_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteEnvironment(gomock.Any(), gomock.Eq(&amplifygen3.DeleteEnvironmentInput{
			AppName:         ptr.String("app-1"),
			EnvironmentName: ptr.String("staging"),
		})).
		Return(&amplifygen3.DeleteEnvironmentOutput{}, nil)

	environment := &AmplifyGen3Environment{
		svc:        mockSvc,
		AppName:    ptr.String("app-1"),
		Name:       ptr.String("staging"),
		waitChecks: 5,
	}

	a.Nil(environment.Remove(context.TODO()))
	a.Equal(1, environment.deleteAttempts)
	a.Equal(0, environment.waitChecks)
}

// An environment deleted with its app, or by a previous attempt, is gone.
func Test_Mock_AmplifyGen3Environment_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteEnvironment(gomock.Any(), gomock.Any()).
		Return(nil, testAG3NotFound("DeleteEnvironment"))

	environment := &AmplifyGen3Environment{
		svc:     mockSvc,
		AppName: ptr.String("app-1"),
		Name:    ptr.String("staging"),
	}

	a.Nil(environment.Remove(context.TODO()))
	a.Equal(0, environment.deleteAttempts)
}

func Test_Mock_AmplifyGen3Environment_RemoveError(t *testing.T) {
	for _, deleteErr := range []error{
		testAG3Conflict("DeleteEnvironment"),
		testAG3Throttled("DeleteEnvironment"),
	} {
		t.Run(deleteErr.Error(), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			mockSvc.EXPECT().
				DeleteEnvironment(gomock.Any(), gomock.Any()).
				Return(nil, deleteErr)

			environment := &AmplifyGen3Environment{
				svc:     mockSvc,
				AppName: ptr.String("app-1"),
				Name:    ptr.String("staging"),
			}

			err := environment.Remove(context.TODO())
			a.ErrorIs(err, deleteErr)
			a.Equal(0, environment.deleteAttempts)

			var hold liberrors.ErrHoldResource
			a.False(errors.As(err, &hold))
		})
	}
}

func Test_Mock_AmplifyGen3Environment_HandleWait(t *testing.T) {
	getErr := testAG3Throttled("GetEnvironment")

	cases := []struct {
		name    string
		getErr  error
		wantNil bool
	}{
		{name: "gone", getErr: testAG3NotFound("GetEnvironment"), wantNil: true},
		{name: "get error", getErr: getErr},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			mockSvc.EXPECT().
				GetEnvironment(gomock.Any(), gomock.Eq(&amplifygen3.GetEnvironmentInput{
					AppName:         ptr.String("app-1"),
					EnvironmentName: ptr.String("staging"),
				})).
				Return(nil, c.getErr)

			environment := &AmplifyGen3Environment{
				svc:     mockSvc,
				AppName: ptr.String("app-1"),
				Name:    ptr.String("staging"),
			}

			err := environment.HandleWait(context.TODO())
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

func Test_Mock_AmplifyGen3Environment_HandleWaitChecksCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteEnvironment(gomock.Any(), gomock.Any()).
		Return(&amplifygen3.DeleteEnvironmentOutput{}, nil)
	mockSvc.EXPECT().
		GetEnvironment(gomock.Any(), gomock.Any()).
		Return(&amplifygen3.GetEnvironmentOutput{EnvironmentName: ptr.String("staging")}, nil).
		Times(amplifyGen3MaxWaitChecks + 1)

	environment := &AmplifyGen3Environment{
		svc:     mockSvc,
		AppName: ptr.String("app-1"),
		Name:    ptr.String("staging"),
	}

	a.NoError(environment.Remove(context.TODO()))

	var wait liberrors.ErrWaitResource
	for range amplifyGen3MaxWaitChecks {
		a.True(errors.As(environment.HandleWait(context.TODO()), &wait))
	}

	err := environment.HandleWait(context.TODO())
	a.False(errors.As(err, &wait))
	a.ErrorContains(err, fmt.Sprintf("environment still exists after %d checks", amplifyGen3MaxWaitChecks))
}

func Test_Mock_AmplifyGen3Environment_HandleWaitReportsRemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	conflict := testAG3Conflict("DeleteEnvironment")
	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteEnvironment(gomock.Any(), gomock.Any()).
			Return(nil, conflict),
		mockSvc.EXPECT().
			GetEnvironment(gomock.Any(), gomock.Any()).
			Return(&amplifygen3.GetEnvironmentOutput{EnvironmentName: ptr.String("staging")}, nil),
	)

	environment := &AmplifyGen3Environment{
		svc:     mockSvc,
		AppName: ptr.String("app-1"),
		Name:    ptr.String("staging"),
	}

	a.ErrorIs(environment.Remove(context.TODO()), conflict)

	err := environment.HandleWait(context.TODO())
	a.ErrorIs(err, conflict)

	var wait liberrors.ErrWaitResource
	a.False(errors.As(err, &wait))
}

func Test_Mock_AmplifyGen3Environment_RemoveAttemptsCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	environment := &AmplifyGen3Environment{
		svc:     mockSvc,
		AppName: ptr.String("app-1"),
		Name:    ptr.String("staging"),
	}

	exists := &amplifygen3.GetEnvironmentOutput{EnvironmentName: ptr.String("staging")}

	var wait liberrors.ErrWaitResource

	for range amplifyGen3MaxDeleteAttempts {
		gomock.InOrder(
			mockSvc.EXPECT().
				DeleteEnvironment(gomock.Any(), gomock.Any()).
				Return(&amplifygen3.DeleteEnvironmentOutput{}, nil),
			mockSvc.EXPECT().
				GetEnvironment(gomock.Any(), gomock.Any()).
				Return(exists, nil),
		)

		a.NoError(environment.Remove(context.TODO()))

		environment.waitChecks = amplifyGen3MaxWaitChecks
		err := environment.HandleWait(context.TODO())
		a.Error(err)
		a.False(errors.As(err, &wait))
	}

	// No further delete is started: DeleteEnvironment has no expectation left.
	mockSvc.EXPECT().
		GetEnvironment(gomock.Any(), gomock.Any()).
		Return(exists, nil)

	capErr := environment.Remove(context.TODO())
	a.ErrorContains(capErr, fmt.Sprintf("did not complete after %d attempts", amplifyGen3MaxDeleteAttempts))

	err := environment.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.False(errors.As(err, &wait))
}
