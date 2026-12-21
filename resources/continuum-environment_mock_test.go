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

	"github.com/aws/aws-sdk-go-v2/service/continuum"
	continuumtypes "github.com/aws/aws-sdk-go-v2/service/continuum/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_continuum"
	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const (
	testContinuumEnvARN1 = "arn:aws:continuum:us-east-1:012345678901:environments/env1"
	testContinuumEnvARN2 = "arn:aws:continuum:us-east-1:012345678901:environments/env2"
)

func testContinuumEnvironment(svc ContinuumAPI) *ContinuumEnvironment {
	return &ContinuumEnvironment{
		svc:  svc,
		ID:   ptr.String("env1"),
		ARN:  ptr.String(testContinuumEnvARN1),
		Name: ptr.String("environment-1"),
	}
}

func Test_Mock_ContinuumEnvironment_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListEnvironments(gomock.Any(), gomock.Eq(&continuum.ListEnvironmentsInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&continuum.ListEnvironmentsOutput{
				Items: []continuumtypes.EnvironmentListEntry{
					{
						EnvironmentId:  ptr.String("env1"),
						EnvironmentArn: ptr.String(testContinuumEnvARN1),
						Name:           ptr.String("environment-1"),
						Status:         continuumtypes.EnvironmentStatusActive,
						CreatedAt:      &created,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListEnvironments(gomock.Any(), gomock.Eq(&continuum.ListEnvironmentsInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&continuum.ListEnvironmentsOutput{
				Items: []continuumtypes.EnvironmentListEntry{
					{
						EnvironmentId:  ptr.String("env2"),
						EnvironmentArn: ptr.String(testContinuumEnvARN2),
						Name:           ptr.String("environment-2"),
						Status:         continuumtypes.EnvironmentStatusActive,
					},
				},
			}, nil),
	)

	lister := &ContinuumEnvironmentLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*ContinuumEnvironment)
	a.Equal("env1", *first.ID)
	a.Equal(testContinuumEnvARN1, *first.ARN)
	a.Equal("environment-1", *first.Name)
	a.Equal(continuumtypes.EnvironmentStatusActive, first.Status)
	a.Equal(created, *first.CreatedAt)

	second := resources[1].(*ContinuumEnvironment)
	a.Equal("env2", *second.ID)
	a.Equal(testContinuumEnvARN2, *second.ARN)
	a.Equal("environment-2", *second.Name)
}

func Test_Mock_ContinuumEnvironment_ListUnsupportedRegion(t *testing.T) {
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	lister := &ContinuumEnvironmentLister{
		svc: mockSvc,
	}

	for _, opts := range []*nuke.ListerOpts{continuumUnsupportedOpts, continuumSupplyChainOnlyOpts} {
		resources, err := lister.List(context.TODO(), opts)
		assert.Nil(t, err, opts.Region.Name)
		assert.Empty(t, resources, opts.Region.Name)
	}
}

func Test_Mock_ContinuumEnvironment_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	listErr := testContinuumThrottled("ListEnvironments")
	mockSvc.EXPECT().
		ListEnvironments(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &ContinuumEnvironmentLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)
	assertContinuumNotSkipped(t, err)
}

func Test_Mock_ContinuumEnvironment_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	env := &ContinuumEnvironment{
		ID:        ptr.String("env1"),
		ARN:       ptr.String(testContinuumEnvARN1),
		Name:      ptr.String("environment-1"),
		Status:    continuumtypes.EnvironmentStatusActive,
		CreatedAt: &created,
	}

	props := env.Properties()

	a.Equal("env1", props.Get("ID"))
	a.Equal(testContinuumEnvARN1, props.Get("ARN"))
	a.Equal("environment-1", props.Get("Name"))
	a.Equal("ACTIVE", props.Get("Status"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal("environment-1", env.String())

	a.Equal("env1", (&ContinuumEnvironment{ID: ptr.String("env1")}).String())
	a.Equal("", (&ContinuumEnvironment{}).String())
}

func Test_Mock_ContinuumEnvironment_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		DeleteEnvironment(gomock.Any(), gomock.Eq(&continuum.DeleteEnvironmentInput{
			EnvironmentId: ptr.String("env1"),
		})).
		Return(&continuum.DeleteEnvironmentOutput{}, nil)

	env := testContinuumEnvironment(mockSvc)

	a.Nil(env.Remove(context.TODO()))
	a.Equal(1, env.deletion.attempts)
}

func Test_Mock_ContinuumEnvironment_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		DeleteEnvironment(gomock.Any(), gomock.Any()).
		Return(nil, testContinuumNotFound("DeleteEnvironment"))

	env := testContinuumEnvironment(mockSvc)

	a.Nil(env.Remove(context.TODO()))
	a.Equal(0, env.deletion.attempts)
}

func Test_Mock_ContinuumEnvironment_RemoveError(t *testing.T) {
	for _, deleteErr := range []error{
		testContinuumConflict("DeleteEnvironment"),
		testContinuumAccessDenied("DeleteEnvironment"),
	} {
		t.Run(deleteErr.Error(), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

			mockSvc.EXPECT().
				DeleteEnvironment(gomock.Any(), gomock.Any()).
				Return(nil, deleteErr)

			env := testContinuumEnvironment(mockSvc)

			// A conflict, for example with a pentest that is still running, is a plain error and never holds.
			err := env.Remove(context.TODO())
			a.ErrorIs(err, deleteErr)
			assertContinuumPlainError(t, err)
			a.Equal(0, env.deletion.attempts)
		})
	}
}

func Test_Mock_ContinuumEnvironment_HandleWait(t *testing.T) {
	getErr := testContinuumThrottled("GetEnvironment")

	cases := []struct {
		name     string
		resp     *continuum.GetEnvironmentOutput
		err      error
		wantNil  bool
		wantWait bool
	}{
		{name: "gone", err: testContinuumNotFound("GetEnvironment"), wantNil: true},
		{name: "get error", err: getErr},
		{
			name:     "still there",
			resp:     &continuum.GetEnvironmentOutput{Status: continuumtypes.EnvironmentStatusActive},
			wantWait: true,
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

			mockSvc.EXPECT().
				GetEnvironment(gomock.Any(), gomock.Eq(&continuum.GetEnvironmentInput{
					EnvironmentId: ptr.String("env1"),
				})).
				Return(c.resp, c.err)

			env := testContinuumEnvironment(mockSvc)
			env.deletion.accepted()

			err := env.HandleWait(context.TODO())

			switch {
			case c.wantNil:
				a.Nil(err)
			case c.wantWait:
				var wait liberrors.ErrWaitResource
				a.True(errors.As(err, &wait))
				a.ErrorContains(err, "environment status is ACTIVE")
			default:
				// The cause ends up as the item's reason, so it must be passed through.
				a.ErrorIs(err, getErr)
				assertContinuumPlainError(t, err)
			}
		})
	}
}

// A Failed item gets Remove and then HandleWait in one libnuke pass, and HandleWait's error replaces the item's
// reason. When the delete itself failed, its error must reach the report rather than the item waiting.
func Test_Mock_ContinuumEnvironment_HandleWaitReportsRemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	deleteErr := testContinuumConflict("DeleteEnvironment")
	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteEnvironment(gomock.Any(), gomock.Any()).
			Return(nil, deleteErr),
		mockSvc.EXPECT().
			GetEnvironment(gomock.Any(), gomock.Any()).
			Return(&continuum.GetEnvironmentOutput{Status: continuumtypes.EnvironmentStatusActive}, nil),
	)

	env := testContinuumEnvironment(mockSvc)

	a.ErrorIs(env.Remove(context.TODO()), deleteErr)

	err := env.HandleWait(context.TODO())
	a.ErrorIs(err, deleteErr)
	a.ErrorContains(err, "status is ACTIVE")
	assertContinuumPlainError(t, err)
}

// A delete that is accepted but never completes is waited on for continuumMaxWaitChecks checks, and started at
// most continuumMaxDeleteAttempts times. After that, Remove and HandleWait both return the same plain error, so
// the item stays failed and the run can end.
func Test_Mock_ContinuumEnvironment_DeleteCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	stillThere := &continuum.GetEnvironmentOutput{Status: continuumtypes.EnvironmentStatusActive}
	mockSvc.EXPECT().
		GetEnvironment(gomock.Any(), gomock.Any()).
		Return(stillThere, nil).
		AnyTimes()

	env := testContinuumEnvironment(mockSvc)

	for attempt := 1; attempt <= continuumMaxDeleteAttempts; attempt++ {
		mockSvc.EXPECT().
			DeleteEnvironment(gomock.Any(), gomock.Any()).
			Return(&continuum.DeleteEnvironmentOutput{}, nil)

		a.NoError(env.Remove(context.TODO()))
		a.Equal(attempt, env.deletion.attempts)

		for range continuumMaxWaitChecks {
			var wait liberrors.ErrWaitResource
			a.True(errors.As(env.HandleWait(context.TODO()), &wait))
		}

		// The checks of this attempt ran out, so the item fails and the next pass starts the delete again.
		err := env.HandleWait(context.TODO())
		assertContinuumPlainError(t, err)
		a.ErrorContains(err, fmt.Sprintf("did not complete after %d checks", continuumMaxWaitChecks))
	}

	// No further delete is started: DeleteEnvironment has no expectation left.
	capMsg := fmt.Sprintf("environment deletion did not complete after %d attempts", continuumMaxDeleteAttempts)

	capErr := env.Remove(context.TODO())
	assertContinuumPlainError(t, capErr)
	a.ErrorContains(capErr, capMsg)

	// HandleWait's error becomes the item's reason, so it must carry the cap.
	err := env.HandleWait(context.TODO())
	assertContinuumPlainError(t, err)
	a.ErrorIs(err, capErr)
	a.ErrorContains(err, capMsg)

	// The counter isn't reset by Remove, so the cap holds on every later pass.
	a.ErrorContains(env.Remove(context.TODO()), capMsg)
	a.Equal(continuumMaxDeleteAttempts, env.deletion.attempts)
}

// An environment that is gone is removed even after the cap.
func Test_Mock_ContinuumEnvironment_HandleWaitGoneAfterCap(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		GetEnvironment(gomock.Any(), gomock.Any()).
		Return(nil, testContinuumNotFound("GetEnvironment"))

	env := testContinuumEnvironment(mockSvc)
	env.deletion.attempts = continuumMaxDeleteAttempts

	a.Error(env.Remove(context.TODO()))
	a.Nil(env.HandleWait(context.TODO()))
}
