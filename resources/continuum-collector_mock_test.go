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

const testContinuumCollectorARN = "arn:aws:continuum:us-east-1:012345678901:collectors/collector1"

func testContinuumCollector(svc ContinuumAPI) *ContinuumCollector {
	return &ContinuumCollector{
		svc:    svc,
		ID:     ptr.String("collector1"),
		ARN:    ptr.String(testContinuumCollectorARN),
		Status: continuumtypes.CollectorStatusActive,
	}
}

func Test_Mock_ContinuumCollector_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)

	mockSvc.EXPECT().
		ListCollectors(gomock.Any(), gomock.Eq(&continuum.ListCollectorsInput{})).
		Return(&continuum.ListCollectorsOutput{
			Items: []continuumtypes.CollectorSummary{
				{
					CollectorId:  ptr.String("collector1"),
					CollectorArn: ptr.String(testContinuumCollectorARN),
					Type:         continuumtypes.CollectorTypeAwsCollector,
					// A collector that is being deleted is still listed and not filtered.
					Status:    continuumtypes.CollectorStatusPendingDeletion,
					CreatedAt: &created,
				},
			},
		}, nil)

	lister := &ContinuumCollectorLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.Nil(err)
	a.Len(resources, 1)

	collector := resources[0].(*ContinuumCollector)
	a.Equal("collector1", *collector.ID)
	a.Equal(testContinuumCollectorARN, *collector.ARN)
	a.Equal(continuumtypes.CollectorTypeAwsCollector, collector.Type)
	a.Equal(continuumtypes.CollectorStatusPendingDeletion, collector.Status)
	a.Equal(created, *collector.CreatedAt)
}

func Test_Mock_ContinuumCollector_ListEmpty(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		ListCollectors(gomock.Any(), gomock.Any()).
		Return(&continuum.ListCollectorsOutput{}, nil)

	lister := &ContinuumCollectorLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_ContinuumCollector_ListUnsupportedRegion(t *testing.T) {
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	lister := &ContinuumCollectorLister{
		svc: mockSvc,
	}

	for _, opts := range []*nuke.ListerOpts{continuumUnsupportedOpts, continuumSupplyChainOnlyOpts} {
		resources, err := lister.List(context.TODO(), opts)
		assert.Nil(t, err, opts.Region.Name)
		assert.Empty(t, resources, opts.Region.Name)
	}
}

func Test_Mock_ContinuumCollector_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	listErr := testContinuumThrottled("ListCollectors")
	mockSvc.EXPECT().
		ListCollectors(gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &ContinuumCollectorLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), continuumTestOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)
	assertContinuumNotSkipped(t, err)
}

func Test_Mock_ContinuumCollector_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	collector := &ContinuumCollector{
		ID:        ptr.String("collector1"),
		ARN:       ptr.String(testContinuumCollectorARN),
		Type:      continuumtypes.CollectorTypeAwsCollector,
		Status:    continuumtypes.CollectorStatusActive,
		CreatedAt: &created,
	}

	props := collector.Properties()

	a.Equal("collector1", props.Get("ID"))
	a.Equal(testContinuumCollectorARN, props.Get("ARN"))
	a.Equal("AWS_COLLECTOR", props.Get("Type"))
	a.Equal("ACTIVE", props.Get("Status"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal("collector1", collector.String())
	a.Equal("", (&ContinuumCollector{}).String())
}

func Test_Mock_ContinuumCollector_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		DeleteCollector(gomock.Any(), gomock.Eq(&continuum.DeleteCollectorInput{
			CollectorId: ptr.String("collector1"),
		})).
		Return(&continuum.DeleteCollectorOutput{}, nil)

	collector := testContinuumCollector(mockSvc)

	a.Nil(collector.Remove(context.TODO()))
	a.Equal(1, collector.deletion.attempts)
}

func Test_Mock_ContinuumCollector_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		DeleteCollector(gomock.Any(), gomock.Any()).
		Return(nil, testContinuumNotFound("DeleteCollector"))

	collector := testContinuumCollector(mockSvc)

	a.Nil(collector.Remove(context.TODO()))
	a.Equal(0, collector.deletion.attempts)
}

func Test_Mock_ContinuumCollector_RemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	// Only a conflict looks up the status; any other error is returned without further calls.
	deleteErr := testContinuumAccessDenied("DeleteCollector")
	mockSvc.EXPECT().
		DeleteCollector(gomock.Any(), gomock.Any()).
		Return(nil, deleteErr)

	collector := testContinuumCollector(mockSvc)

	err := collector.Remove(context.TODO())
	a.ErrorIs(err, deleteErr)
	assertContinuumPlainError(t, err)
	a.Equal(0, collector.deletion.attempts)
}

func Test_Mock_ContinuumCollector_RemoveConflict(t *testing.T) {
	cases := []struct {
		name         string
		resp         *continuum.GetCollectorOutput
		getErr       error
		wantNil      bool
		wantAttempts int
	}{
		{
			// The collector is already being deleted, which counts as an accepted delete.
			name:         "pending deletion",
			resp:         &continuum.GetCollectorOutput{Status: continuumtypes.CollectorStatusPendingDeletion},
			wantNil:      true,
			wantAttempts: 1,
		},
		{name: "gone", getErr: testContinuumNotFound("GetCollector"), wantNil: true},
		{name: "active", resp: &continuum.GetCollectorOutput{Status: continuumtypes.CollectorStatusActive}},
		{name: "get error", getErr: testContinuumThrottled("GetCollector")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

			deleteErr := testContinuumConflict("DeleteCollector")
			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteCollector(gomock.Any(), gomock.Any()).
					Return(nil, deleteErr),
				mockSvc.EXPECT().
					GetCollector(gomock.Any(), gomock.Eq(&continuum.GetCollectorInput{
						CollectorId: ptr.String("collector1"),
					})).
					Return(c.resp, c.getErr),
			)

			collector := testContinuumCollector(mockSvc)

			err := collector.Remove(context.TODO())
			a.Equal(c.wantAttempts, collector.deletion.attempts)

			if c.wantNil {
				a.Nil(err)
				return
			}

			// The delete's own error is reported, not the lookup's, and a conflict never holds.
			a.ErrorIs(err, deleteErr)
			assertContinuumPlainError(t, err)
		})
	}
}

func Test_Mock_ContinuumCollector_HandleWait(t *testing.T) {
	getErr := testContinuumThrottled("GetCollector")

	cases := []struct {
		name     string
		resp     *continuum.GetCollectorOutput
		err      error
		wantNil  bool
		wantWait string
	}{
		{name: "gone", err: testContinuumNotFound("GetCollector"), wantNil: true},
		{name: "get error", err: getErr},
		{
			name:     "pending deletion",
			resp:     &continuum.GetCollectorOutput{Status: continuumtypes.CollectorStatusPendingDeletion},
			wantWait: "collector status is PENDING_DELETION",
		},
		{
			// Right after an accepted delete the status may not have changed yet.
			name:     "active",
			resp:     &continuum.GetCollectorOutput{Status: continuumtypes.CollectorStatusActive},
			wantWait: "collector status is ACTIVE",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

			mockSvc.EXPECT().
				GetCollector(gomock.Any(), gomock.Any()).
				Return(c.resp, c.err)

			collector := testContinuumCollector(mockSvc)
			collector.deletion.accepted()

			err := collector.HandleWait(context.TODO())

			switch {
			case c.wantNil:
				a.Nil(err)
			case c.wantWait != "":
				var wait liberrors.ErrWaitResource
				a.True(errors.As(err, &wait))
				a.ErrorContains(err, c.wantWait)
			default:
				a.ErrorIs(err, getErr)
				assertContinuumPlainError(t, err)
			}
		})
	}
}

func Test_Mock_ContinuumCollector_HandleWaitReportsRemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	deleteErr := testContinuumAccessDenied("DeleteCollector")
	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteCollector(gomock.Any(), gomock.Any()).
			Return(nil, deleteErr),
		mockSvc.EXPECT().
			GetCollector(gomock.Any(), gomock.Any()).
			Return(&continuum.GetCollectorOutput{Status: continuumtypes.CollectorStatusActive}, nil),
	)

	collector := testContinuumCollector(mockSvc)

	a.ErrorIs(collector.Remove(context.TODO()), deleteErr)

	err := collector.HandleWait(context.TODO())
	a.ErrorIs(err, deleteErr)
	a.ErrorContains(err, "status is ACTIVE")
	assertContinuumPlainError(t, err)
}

// A deletion that stays PENDING_DELETION is waited on for continuumMaxWaitChecks checks, and started at most
// continuumMaxDeleteAttempts times. After that, Remove and HandleWait both return the same plain error.
func Test_Mock_ContinuumCollector_DeleteCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)

	mockSvc.EXPECT().
		GetCollector(gomock.Any(), gomock.Any()).
		Return(&continuum.GetCollectorOutput{Status: continuumtypes.CollectorStatusPendingDeletion}, nil).
		AnyTimes()

	collector := testContinuumCollector(mockSvc)

	for attempt := 1; attempt <= continuumMaxDeleteAttempts; attempt++ {
		mockSvc.EXPECT().
			DeleteCollector(gomock.Any(), gomock.Any()).
			Return(&continuum.DeleteCollectorOutput{}, nil)

		a.NoError(collector.Remove(context.TODO()))
		a.Equal(attempt, collector.deletion.attempts)

		for range continuumMaxWaitChecks {
			var wait liberrors.ErrWaitResource
			a.True(errors.As(collector.HandleWait(context.TODO()), &wait))
		}

		err := collector.HandleWait(context.TODO())
		assertContinuumPlainError(t, err)
		a.ErrorContains(err, "status is PENDING_DELETION")
	}

	// No further delete is started: DeleteCollector has no expectation left.
	capMsg := fmt.Sprintf("collector deletion did not complete after %d attempts", continuumMaxDeleteAttempts)

	capErr := collector.Remove(context.TODO())
	assertContinuumPlainError(t, capErr)
	a.ErrorContains(capErr, capMsg)

	err := collector.HandleWait(context.TODO())
	assertContinuumPlainError(t, err)
	a.ErrorIs(err, capErr)
	a.ErrorContains(err, capMsg)
}
