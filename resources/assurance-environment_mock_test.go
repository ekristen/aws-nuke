package resources

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/assurance"
	assurancetypes "github.com/aws/aws-sdk-go-v2/service/assurance/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_assurance"
)

func Test_Mock_AssuranceEnvironment_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListEnvironments(gomock.Any(), gomock.Eq(&assurance.ListEnvironmentsInput{
				MaxResults: ptr.Int32(1000),
			}), gomock.Any()).
			Return(&assurance.ListEnvironmentsOutput{
				Environments: []assurancetypes.EnvironmentSummary{testAssuranceEnv(testAssuranceEnvARN1, "env-1")},
				NextToken:    ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListEnvironments(gomock.Any(), gomock.Eq(&assurance.ListEnvironmentsInput{
				MaxResults: ptr.Int32(1000),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&assurance.ListEnvironmentsOutput{
				Environments: []assurancetypes.EnvironmentSummary{testAssuranceEnv(testAssuranceEnvARN2, "env-2")},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&assurance.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAssuranceEnvARN1),
			})).
			Return(&assurance.ListTagsForResourceOutput{
				Tags: []assurancetypes.Tag{{Key: ptr.String("env"), Value: ptr.String("test")}},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&assurance.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAssuranceEnvARN2),
			})).
			Return(&assurance.ListTagsForResourceOutput{}, nil),
	)

	lister := &AssuranceEnvironmentLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), assuranceTestOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*AssuranceEnvironment)
	a.Equal("env-1", *first.Name)
	a.Equal("env-1-id", *first.ID)
	a.Equal(testAssuranceEnvARN1, *first.ARN)
	a.Equal(assurancetypes.EnvironmentStatusCreated, first.Status)
	a.Equal("test", first.Tags["env"])

	second := resources[1].(*AssuranceEnvironment)
	a.Equal("env-2", *second.Name)
	a.Empty(second.Tags)
}

func Test_Mock_AssuranceEnvironment_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	lister := &AssuranceEnvironmentLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), assuranceUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AssuranceEnvironment_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	expectAssuranceEnvironments(mockSvc, testAssuranceEnv(testAssuranceEnvARN1, "env-1"))
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testAssuranceDenied)

	lister := &AssuranceEnvironmentLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), assuranceTestOpts)
	a.Nil(err)
	a.Len(resources, 1)

	env := resources[0].(*AssuranceEnvironment)
	a.Equal("env-1", *env.Name)
	a.Nil(env.Tags)
}

func Test_Mock_AssuranceEnvironment_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	mockSvc.EXPECT().
		ListEnvironments(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, testAssuranceDenied)

	lister := &AssuranceEnvironmentLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), assuranceTestOpts)
	a.ErrorIs(err, testAssuranceDenied)
	a.Nil(resources)
}

func Test_Mock_AssuranceEnvironment_Properties(t *testing.T) {
	a := assert.New(t)

	env := &AssuranceEnvironment{
		Name:   ptr.String("env-1"),
		ID:     ptr.String("env-1-id"),
		ARN:    ptr.String(testAssuranceEnvARN1),
		Status: assurancetypes.EnvironmentStatusCreated,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := env.Properties()

	a.Equal("env-1", props.Get("Name"))
	a.Equal("env-1-id", props.Get("ID"))
	a.Equal(testAssuranceEnvARN1, props.Get("ARN"))
	a.Equal("CREATED", props.Get("Status"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("env-1", env.String())

	a.Equal("", (&AssuranceEnvironment{}).String())
}

func Test_Mock_AssuranceEnvironment_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	mockSvc.EXPECT().
		DeleteEnvironment(gomock.Any(), gomock.Eq(&assurance.DeleteEnvironmentInput{
			EnvironmentArn: ptr.String(testAssuranceEnvARN1),
		})).
		Return(&assurance.DeleteEnvironmentOutput{}, nil)

	env := &AssuranceEnvironment{
		svc: mockSvc,
		ARN: ptr.String(testAssuranceEnvARN1),
	}

	a.Nil(env.Remove(context.TODO()))
}

func Test_Mock_AssuranceEnvironment_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteEnvironment(gomock.Any(), gomock.Any()).
			Return(nil, testAssuranceNotFound),
		mockSvc.EXPECT().
			GetEnvironment(gomock.Any(), gomock.Any()).
			Return(nil, testAssuranceNotFound),
	)

	env := &AssuranceEnvironment{
		svc: mockSvc,
		ARN: ptr.String(testAssuranceEnvARN1),
	}

	a.Nil(env.Remove(context.TODO()))
	a.Nil(env.HandleWait(context.TODO()))
}

// While the environment has projects the delete is rejected with a conflict. It must fail, not hold, so it is
// retried once the projects are gone, and HandleWait must keep that error as the item's reason.
func Test_Mock_AssuranceEnvironment_RemoveConflict(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	conflict := &assurancetypes.ConflictException{Message: ptr.String("conflict")}
	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteEnvironment(gomock.Any(), gomock.Any()).
			Return(nil, conflict),
		mockSvc.EXPECT().
			GetEnvironment(gomock.Any(), gomock.Any()).
			Return(testAssuranceEnvExists(), nil),
		mockSvc.EXPECT().
			DeleteEnvironment(gomock.Any(), gomock.Any()).
			Return(&assurance.DeleteEnvironmentOutput{}, nil),
		mockSvc.EXPECT().
			GetEnvironment(gomock.Any(), gomock.Any()).
			Return(nil, testAssuranceNotFound),
	)

	env := &AssuranceEnvironment{
		svc: mockSvc,
		ARN: ptr.String(testAssuranceEnvARN1),
	}

	var hold liberrors.ErrHoldResource
	var wait liberrors.ErrWaitResource

	err := env.Remove(context.TODO())
	a.ErrorIs(err, conflict)
	a.False(errors.As(err, &hold))

	// The environment still exists, so the failed delete stays the item's reason.
	err = env.HandleWait(context.TODO())
	a.ErrorIs(err, conflict)
	a.False(errors.As(err, &wait))

	// Once the projects are gone, the retried delete is accepted and the earlier error is no longer reported.
	a.NoError(env.Remove(context.TODO()))
	a.NoError(env.HandleWait(context.TODO()))
}

// After a failed delete, HandleWait still looks the environment up. If it is gone, nil lets libnuke list it again
// and mark the item finished; otherwise the delete's error stays the item's reason.
func Test_Mock_AssuranceEnvironment_RemoveError(t *testing.T) {
	cases := []struct {
		name    string
		getOut  *assurance.GetEnvironmentOutput
		getErr  error
		wantNil bool
	}{
		{name: "still exists", getOut: testAssuranceEnvExists()},
		{name: "gone", getErr: testAssuranceNotFound, wantNil: true},
		{name: "lookup error", getErr: testAssuranceThrottle},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteEnvironment(gomock.Any(), gomock.Any()).
					Return(nil, testAssuranceDenied),
				mockSvc.EXPECT().
					GetEnvironment(gomock.Any(), gomock.Any()).
					Return(c.getOut, c.getErr),
			)

			env := &AssuranceEnvironment{
				svc: mockSvc,
				ARN: ptr.String(testAssuranceEnvARN1),
			}

			err := env.Remove(context.TODO())
			a.ErrorIs(err, testAssuranceDenied)

			var hold liberrors.ErrHoldResource
			a.False(errors.As(err, &hold))

			err = env.HandleWait(context.TODO())
			if c.wantNil {
				a.Nil(err)
				return
			}

			var wait liberrors.ErrWaitResource
			a.ErrorIs(err, testAssuranceDenied)
			a.False(errors.As(err, &wait))
		})
	}
}

func Test_Mock_AssuranceEnvironment_HandleWait(t *testing.T) {
	cases := []struct {
		name     string
		getErr   error
		wantNil  bool
		wantWait bool
	}{
		{name: "gone", getErr: testAssuranceNotFound, wantNil: true},
		{name: "still exists", wantWait: true},
		{name: "lookup error", getErr: testAssuranceThrottle},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

			var out *assurance.GetEnvironmentOutput
			if c.getErr == nil {
				out = testAssuranceEnvExists()
			}

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteEnvironment(gomock.Any(), gomock.Any()).
					Return(&assurance.DeleteEnvironmentOutput{}, nil),
				mockSvc.EXPECT().
					GetEnvironment(gomock.Any(), gomock.Eq(&assurance.GetEnvironmentInput{
						Lookup: &assurancetypes.EnvironmentLookupMemberEnvironmentArn{Value: testAssuranceEnvARN1},
					})).
					Return(out, c.getErr),
			)

			env := &AssuranceEnvironment{
				svc: mockSvc,
				ARN: ptr.String(testAssuranceEnvARN1),
			}

			a.NoError(env.Remove(context.TODO()))
			err := env.HandleWait(context.TODO())

			var wait liberrors.ErrWaitResource
			switch {
			case c.wantNil:
				a.Nil(err)
			case c.wantWait:
				a.True(errors.As(err, &wait))
			default:
				// The cause ends up as the item's reason, so it must be passed through.
				a.ErrorIs(err, c.getErr)
				a.False(errors.As(err, &wait))
			}
		})
	}
}

// An environment that is still there after assuranceMaxWaitPolls checks fails, so its delete is started again,
// at most assuranceMaxDeleteAttempts times. After that Remove and HandleWait return the same plain error while the
// environment exists, so the item stays failed and the run can end. An environment that is gone by a later check
// still ends finished.
func Test_Mock_AssuranceEnvironment_DeleteCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	env := &AssuranceEnvironment{
		svc: mockSvc,
		ARN: ptr.String(testAssuranceEnvARN1),
	}

	var hold liberrors.ErrHoldResource
	var wait liberrors.ErrWaitResource

	for range assuranceMaxDeleteAttempts {
		mockSvc.EXPECT().
			DeleteEnvironment(gomock.Any(), gomock.Any()).
			Return(&assurance.DeleteEnvironmentOutput{}, nil)
		mockSvc.EXPECT().
			GetEnvironment(gomock.Any(), gomock.Any()).
			Return(testAssuranceEnvExists(), nil).
			Times(assuranceMaxWaitPolls + 1)

		a.NoError(env.Remove(context.TODO()))

		for range assuranceMaxWaitPolls {
			a.True(errors.As(env.HandleWait(context.TODO()), &wait))
		}

		// The check after the last one finds the environment still there and fails, so the delete is started again.
		err := env.HandleWait(context.TODO())
		a.ErrorContains(err, fmt.Sprintf("environment still exists %d checks", assuranceMaxWaitPolls))
		a.False(errors.As(err, &wait))
	}

	// No further delete: DeleteEnvironment has no expectation left. Each check still looks the environment up.
	capMsg := fmt.Sprintf("environment deletion did not complete after %d attempts", assuranceMaxDeleteAttempts)

	mockSvc.EXPECT().
		GetEnvironment(gomock.Any(), gomock.Any()).
		Return(testAssuranceEnvExists(), nil).
		Times(2)

	capErr := env.Remove(context.TODO())
	a.EqualError(capErr, capMsg)
	a.False(errors.As(capErr, &hold))

	err := env.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.False(errors.As(err, &wait))

	// Every later pass returns the same error while the environment exists.
	a.EqualError(env.Remove(context.TODO()), capMsg)
	a.EqualError(env.HandleWait(context.TODO()), capMsg)

	// Once the background deletion has finished, HandleWait returns nil so libnuke marks the item finished.
	mockSvc.EXPECT().
		GetEnvironment(gomock.Any(), gomock.Any()).
		Return(nil, testAssuranceNotFound)

	a.EqualError(env.Remove(context.TODO()), capMsg)
	a.Nil(env.HandleWait(context.TODO()))
}

func testAssuranceEnvExists() *assurance.GetEnvironmentOutput {
	return &assurance.GetEnvironmentOutput{
		Environment: &assurancetypes.Environment{
			EnvironmentArn: ptr.String(testAssuranceEnvARN1),
			Status:         assurancetypes.EnvironmentStatusCreated,
		},
	}
}
