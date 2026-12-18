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

	"github.com/aws/aws-sdk-go-v2/service/credentialbrokercontrol"
	credentialbrokertypes "github.com/aws/aws-sdk-go-v2/service/credentialbrokercontrol/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/resource"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_credentialbrokercontrol"
)

// testCBPool returns a pool listed with the given status, backed by mockSvc.
func testCBPool(mockSvc CredentialBrokerControlAPI, status credentialbrokertypes.Status) *CredentialBrokerCredentialProviderPool {
	return &CredentialBrokerCredentialProviderPool{
		svc:    mockSvc,
		ID:     ptr.String(testCBPoolID1),
		ARN:    ptr.String(testCBPoolARN1),
		Name:   ptr.String("pool-1"),
		Status: status,
	}
}

func testCBPoolStatus(status credentialbrokertypes.Status) *credentialbrokercontrol.GetCredentialProviderPoolOutput {
	return &credentialbrokercontrol.GetCredentialProviderPoolOutput{Status: status}
}

// expectCBPoolEmpty expects Remove's check that the pool contains no providers.
func expectCBPoolEmpty(mockSvc *mock_credentialbrokercontrol.MockCredentialBrokerControlAPI) *gomock.Call {
	return mockSvc.EXPECT().
		ListCredentialProviders(gomock.Any(), gomock.Eq(&credentialbrokercontrol.ListCredentialProvidersInput{
			CredentialProviderPoolIdentifier: ptr.String(testCBPoolID1),
			MaxResults:                       ptr.Int32(20),
		}), gomock.Any()).
		Return(&credentialbrokercontrol.ListCredentialProvidersOutput{}, nil)
}

func Test_Mock_CredentialBrokerCredentialProviderPool_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListCredentialProviderPools(gomock.Any(), gomock.Eq(&credentialbrokercontrol.ListCredentialProviderPoolsInput{
				MaxResults: ptr.Int32(20),
			}), gomock.Any()).
			Return(&credentialbrokercontrol.ListCredentialProviderPoolsOutput{
				Items: []credentialbrokertypes.CredentialProviderPoolSummary{
					{
						CredentialProviderPoolId:  ptr.String(testCBPoolID1),
						CredentialProviderPoolArn: ptr.String(testCBPoolARN1),
						Name:                      ptr.String("pool-1"),
						Status:                    credentialbrokertypes.StatusReady,
						CreatedAt:                 &created,
						UpdatedAt:                 &updated,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&credentialbrokercontrol.ListTagsForResourceInput{
				ResourceArn: ptr.String(testCBPoolARN1),
			})).
			Return(&credentialbrokercontrol.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListCredentialProviderPools(gomock.Any(), gomock.Eq(&credentialbrokercontrol.ListCredentialProviderPoolsInput{
				MaxResults: ptr.Int32(20),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&credentialbrokercontrol.ListCredentialProviderPoolsOutput{
				Items: []credentialbrokertypes.CredentialProviderPoolSummary{
					{
						// A pool that is already being deleted is listed like any other.
						CredentialProviderPoolId:  ptr.String(testCBPoolID2),
						CredentialProviderPoolArn: ptr.String(testCBPoolARN2),
						Name:                      ptr.String("pool-2"),
						Status:                    credentialbrokertypes.StatusDeleting,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&credentialbrokercontrol.ListTagsForResourceInput{
				ResourceArn: ptr.String(testCBPoolARN2),
			})).
			Return(&credentialbrokercontrol.ListTagsForResourceOutput{
				Tags: map[string]string{},
			}, nil),
	)

	lister := &CredentialBrokerCredentialProviderPoolLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*CredentialBrokerCredentialProviderPool)
	a.Equal(testCBPoolID1, *first.ID)
	a.Equal(testCBPoolARN1, *first.ARN)
	a.Equal("pool-1", *first.Name)
	a.Equal(credentialbrokertypes.StatusReady, first.Status)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	second := resources[1].(*CredentialBrokerCredentialProviderPool)
	a.Equal(testCBPoolID2, *second.ID)
	a.Equal("pool-2", *second.Name)
	a.Equal(credentialbrokertypes.StatusDeleting, second.Status)
	a.Empty(second.Tags)
}

func Test_Mock_CredentialBrokerCredentialProviderPool_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	lister := &CredentialBrokerCredentialProviderPoolLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), credentialBrokerUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_CredentialBrokerCredentialProviderPool_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	mockSvc.EXPECT().
		ListCredentialProviderPools(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&credentialbrokercontrol.ListCredentialProviderPoolsOutput{
			Items: []credentialbrokertypes.CredentialProviderPoolSummary{
				{
					CredentialProviderPoolId:  ptr.String(testCBPoolID1),
					CredentialProviderPoolArn: ptr.String(testCBPoolARN1),
					Name:                      ptr.String("pool-1"),
				},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testCBAccessDenied("ListTagsForResource"))

	lister := &CredentialBrokerCredentialProviderPoolLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	pool := resources[0].(*CredentialBrokerCredentialProviderPool)
	a.Equal("pool-1", *pool.Name)
	a.Nil(pool.Tags)
}

func Test_Mock_CredentialBrokerCredentialProviderPool_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	listErr := testCBAccessDenied("ListCredentialProviderPools")
	mockSvc.EXPECT().
		ListCredentialProviderPools(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &CredentialBrokerCredentialProviderPoolLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	// Errors stay visible: only a region the service isn't in is skipped.
	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

// A pool that is being deleted must stay listed until it is gone, so the type has no Filter.
func Test_Mock_CredentialBrokerCredentialProviderPool_NoFilter(t *testing.T) {
	var pool resource.Resource = &CredentialBrokerCredentialProviderPool{}

	_, ok := pool.(resource.Filter)
	assert.False(t, ok)
}

func Test_Mock_CredentialBrokerCredentialProviderPool_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)
	pool := &CredentialBrokerCredentialProviderPool{
		ID:        ptr.String(testCBPoolID1),
		ARN:       ptr.String(testCBPoolARN1),
		Name:      ptr.String("pool-1"),
		Status:    credentialbrokertypes.StatusReady,
		CreatedAt: &created,
		UpdatedAt: &updated,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := pool.Properties()

	a.Equal(testCBPoolID1, props.Get("ID"))
	a.Equal(testCBPoolARN1, props.Get("ARN"))
	a.Equal("pool-1", props.Get("Name"))
	a.Equal("READY", props.Get("Status"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(updated.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("pool-1", pool.String())
}

func Test_Mock_CredentialBrokerCredentialProviderPool_StringNil(t *testing.T) {
	assert.Equal(t, "", (&CredentialBrokerCredentialProviderPool{}).String())
}

func Test_Mock_CredentialBrokerCredentialProviderPool_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	// The delete takes the ID, not the ARN.
	gomock.InOrder(
		expectCBPoolEmpty(mockSvc),
		mockSvc.EXPECT().
			DeleteCredentialProviderPool(gomock.Any(), gomock.Eq(&credentialbrokercontrol.DeleteCredentialProviderPoolInput{
				CredentialProviderPoolIdentifier: ptr.String(testCBPoolID1),
			})).
			Return(&credentialbrokercontrol.DeleteCredentialProviderPoolOutput{
				Status: credentialbrokertypes.StatusDeleting,
			}, nil),
	)

	pool := testCBPool(mockSvc, credentialbrokertypes.StatusReady)

	a.NoError(pool.Remove(context.TODO()))
	a.Equal(1, pool.deletion.attempts)
}

// A pool that still contains providers isn't deleted, whatever order the resources are removed in. That is a
// plain error, not a hold, and it doesn't use up a delete attempt.
func Test_Mock_CredentialBrokerCredentialProviderPool_RemoveNotEmpty(t *testing.T) {
	cases := []struct {
		name  string
		pages []*credentialbrokercontrol.ListCredentialProvidersOutput
	}{
		{
			name: "first page",
			pages: []*credentialbrokercontrol.ListCredentialProvidersOutput{
				{Items: []credentialbrokertypes.CredentialProviderSummary{{CredentialProviderId: ptr.String(testCBProviderID1)}}},
			},
		},
		{
			// A page can be empty while more remain.
			name: "later page",
			pages: []*credentialbrokercontrol.ListCredentialProvidersOutput{
				{NextToken: ptr.String("page-2")},
				{Items: []credentialbrokertypes.CredentialProviderSummary{{CredentialProviderId: ptr.String(testCBProviderID1)}}},
			},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

			calls := make([]any, 0, len(c.pages)+1)
			var token *string
			for _, page := range c.pages {
				calls = append(calls, mockSvc.EXPECT().
					ListCredentialProviders(gomock.Any(), gomock.Eq(&credentialbrokercontrol.ListCredentialProvidersInput{
						CredentialProviderPoolIdentifier: ptr.String(testCBPoolID1),
						MaxResults:                       ptr.Int32(20),
						NextToken:                        token,
					}), gomock.Any()).
					Return(page, nil))
				token = page.NextToken
			}
			calls = append(calls, mockSvc.EXPECT().
				GetCredentialProviderPool(gomock.Any(), gomock.Any()).
				Return(testCBPoolStatus(credentialbrokertypes.StatusReady), nil))
			gomock.InOrder(calls...)

			pool := testCBPool(mockSvc, credentialbrokertypes.StatusReady)

			// No delete is started: DeleteCredentialProviderPool has no expectation.
			err := pool.Remove(context.TODO())
			a.ErrorIs(err, errCredentialBrokerPoolNotEmpty)
			a.Equal(0, pool.deletion.attempts)

			var hold liberrors.ErrHoldResource
			a.False(errors.As(err, &hold))

			// The item fails with that error, not just the status.
			err = pool.HandleWait(context.TODO())
			a.ErrorIs(err, errCredentialBrokerPoolNotEmpty)
			a.ErrorContains(err, "status is READY")

			var wait liberrors.ErrWaitResource
			a.False(errors.As(err, &wait))
		})
	}
}

func Test_Mock_CredentialBrokerCredentialProviderPool_RemoveProvidersListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	listErr := testCBThrottled("ListCredentialProviders")
	mockSvc.EXPECT().
		ListCredentialProviders(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	pool := testCBPool(mockSvc, credentialbrokertypes.StatusReady)

	err := pool.Remove(context.TODO())
	a.ErrorIs(err, listErr)
	a.Equal(0, pool.deletion.attempts)
}

// A pool that isn't found when its providers are listed is left to the delete to report.
func Test_Mock_CredentialBrokerCredentialProviderPool_RemoveNotFound(t *testing.T) {
	cases := []struct {
		name    string
		listErr error
	}{
		{name: "found"},
		{name: "providers not found", listErr: testCBNotFound("ListCredentialProviders")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

			var listOut *credentialbrokercontrol.ListCredentialProvidersOutput
			if c.listErr == nil {
				listOut = &credentialbrokercontrol.ListCredentialProvidersOutput{}
			}

			gomock.InOrder(
				mockSvc.EXPECT().
					ListCredentialProviders(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(listOut, c.listErr),
				mockSvc.EXPECT().
					DeleteCredentialProviderPool(gomock.Any(), gomock.Any()).
					Return(nil, testCBNotFound("DeleteCredentialProviderPool")),
				mockSvc.EXPECT().
					GetCredentialProviderPool(gomock.Any(), gomock.Eq(&credentialbrokercontrol.GetCredentialProviderPoolInput{
						CredentialProviderPoolIdentifier: ptr.String(testCBPoolID1),
					})).
					Return(nil, testCBNotFound("GetCredentialProviderPool")),
			)

			pool := testCBPool(mockSvc, credentialbrokertypes.StatusFailed)

			a.NoError(pool.Remove(context.TODO()))
			a.Equal(0, pool.deletion.attempts)

			// libnuke then lists the pools again to confirm it is gone.
			a.NoError(pool.HandleWait(context.TODO()))
		})
	}
}

// Not found can also mean still being created, so a pool listed as CREATING holds instead of counting as
// removed, and only for credentialBrokerMaxChecks passes.
func Test_Mock_CredentialBrokerCredentialProviderPool_RemoveNotFoundWhileCreating(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	mockSvc.EXPECT().
		ListCredentialProviders(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, testCBNotFound("ListCredentialProviders")).
		Times(credentialBrokerMaxChecks + 1)
	mockSvc.EXPECT().
		DeleteCredentialProviderPool(gomock.Any(), gomock.Any()).
		Return(nil, testCBNotFound("DeleteCredentialProviderPool")).
		Times(credentialBrokerMaxChecks + 1)

	pool := testCBPool(mockSvc, credentialbrokertypes.StatusCreating)

	var hold liberrors.ErrHoldResource
	for range credentialBrokerMaxChecks {
		err := pool.Remove(context.TODO())
		a.True(errors.As(err, &hold), err)

		// A held item that had failed still gets HandleWait. It returns nil without an API call, so the
		// item stays held.
		a.NoError(pool.HandleWait(context.TODO()))
	}

	err := pool.Remove(context.TODO())
	a.Error(err)
	a.False(errors.As(err, &hold))
	a.ErrorContains(err, fmt.Sprintf("did not settle after %d checks", credentialBrokerMaxChecks))
	a.True(credentialBrokerIsNotFound(err))
	a.Equal(0, pool.deletion.attempts)
}

func Test_Mock_CredentialBrokerCredentialProviderPool_RemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	// Only a conflict reads the status; any other error is returned without further calls.
	deleteErr := testCBAccessDenied("DeleteCredentialProviderPool")
	gomock.InOrder(
		expectCBPoolEmpty(mockSvc),
		mockSvc.EXPECT().
			DeleteCredentialProviderPool(gomock.Any(), gomock.Any()).
			Return(nil, deleteErr),
	)

	pool := testCBPool(mockSvc, credentialbrokertypes.StatusReady)

	err := pool.Remove(context.TODO())
	a.ErrorIs(err, deleteErr)
	a.Equal(0, pool.deletion.attempts)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
}

// On a conflict, the pool's status decides: a transition that ends on its own holds, a delete already in
// progress counts as started, and anything else is a plain error to be retried.
func Test_Mock_CredentialBrokerCredentialProviderPool_RemoveConflict(t *testing.T) {
	cases := []struct {
		name     string
		listed   credentialbrokertypes.Status
		status   credentialbrokertypes.Status
		getErr   error
		hold     bool
		started  bool
		conflict bool
	}{
		{name: "creating", status: credentialbrokertypes.StatusCreating, hold: true},
		{name: "updating", status: credentialbrokertypes.StatusUpdating, hold: true},
		{name: "deleting", status: credentialbrokertypes.StatusDeleting, started: true},
		{name: "ready", status: credentialbrokertypes.StatusReady, conflict: true},
		{name: "failed", status: credentialbrokertypes.StatusFailed, conflict: true},
		{name: "unknown status", status: credentialbrokertypes.Status("NEW_STATUS"), conflict: true},
		{name: "gone", getErr: testCBNotFound("GetCredentialProviderPool")},
		{
			name:   "not found while creating",
			listed: credentialbrokertypes.StatusCreating,
			getErr: testCBNotFound("GetCredentialProviderPool"),
			hold:   true,
		},
		{name: "get error", getErr: testCBThrottled("GetCredentialProviderPool"), conflict: true},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

			deleteErr := testCBConflict("DeleteCredentialProviderPool")
			var getOut *credentialbrokercontrol.GetCredentialProviderPoolOutput
			if c.getErr == nil {
				getOut = testCBPoolStatus(c.status)
			}

			gomock.InOrder(
				expectCBPoolEmpty(mockSvc),
				mockSvc.EXPECT().
					DeleteCredentialProviderPool(gomock.Any(), gomock.Any()).
					Return(nil, deleteErr),
				mockSvc.EXPECT().
					GetCredentialProviderPool(gomock.Any(), gomock.Any()).
					Return(getOut, c.getErr),
			)

			listed := c.listed
			if listed == "" {
				listed = credentialbrokertypes.StatusReady
			}
			pool := testCBPool(mockSvc, listed)

			err := pool.Remove(context.TODO())

			var hold liberrors.ErrHoldResource
			a.Equal(c.hold, errors.As(err, &hold), err)

			switch {
			case c.conflict:
				a.ErrorIs(err, deleteErr)
				a.False(errors.As(err, &hold))
			case !c.hold:
				a.NoError(err)
			}

			if c.started {
				a.Equal(1, pool.deletion.attempts)
			} else {
				a.Equal(0, pool.deletion.attempts)
			}
		})
	}
}

// A pool that stays in a transition holds only for credentialBrokerMaxChecks passes, then fails.
func Test_Mock_CredentialBrokerCredentialProviderPool_RemoveHoldCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	deleteErr := testCBConflict("DeleteCredentialProviderPool")
	expectCBPoolEmpty(mockSvc).Times(credentialBrokerMaxChecks + 1)
	mockSvc.EXPECT().
		DeleteCredentialProviderPool(gomock.Any(), gomock.Any()).
		Return(nil, deleteErr).
		Times(credentialBrokerMaxChecks + 1)
	mockSvc.EXPECT().
		GetCredentialProviderPool(gomock.Any(), gomock.Any()).
		Return(testCBPoolStatus(credentialbrokertypes.StatusUpdating), nil).
		Times(credentialBrokerMaxChecks + 1)

	pool := testCBPool(mockSvc, credentialbrokertypes.StatusReady)

	var hold liberrors.ErrHoldResource
	for range credentialBrokerMaxChecks {
		err := pool.Remove(context.TODO())
		a.True(errors.As(err, &hold), err)
	}

	err := pool.Remove(context.TODO())
	a.ErrorIs(err, deleteErr)
	a.False(errors.As(err, &hold))
	a.ErrorContains(err, "credential provider pool did not settle after 60 checks, status is UPDATING")
}

// HandleWait after a delete the service accepted.
func Test_Mock_CredentialBrokerCredentialProviderPool_HandleWait(t *testing.T) {
	cases := []struct {
		name   string
		out    *credentialbrokercontrol.GetCredentialProviderPoolOutput
		getErr error
		wait   bool
	}{
		{name: "gone", getErr: testCBNotFound("GetCredentialProviderPool")},
		{name: "deleting", out: testCBPoolStatus(credentialbrokertypes.StatusDeleting), wait: true},
		// Right after a delete, the status may not show it yet.
		{name: "ready", out: testCBPoolStatus(credentialbrokertypes.StatusReady), wait: true},
		{name: "get error", getErr: testCBThrottled("GetCredentialProviderPool")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

			gomock.InOrder(
				expectCBPoolEmpty(mockSvc),
				mockSvc.EXPECT().
					DeleteCredentialProviderPool(gomock.Any(), gomock.Any()).
					Return(&credentialbrokercontrol.DeleteCredentialProviderPoolOutput{}, nil),
				mockSvc.EXPECT().
					GetCredentialProviderPool(gomock.Any(), gomock.Eq(&credentialbrokercontrol.GetCredentialProviderPoolInput{
						CredentialProviderPoolIdentifier: ptr.String(testCBPoolID1),
					})).
					Return(c.out, c.getErr),
			)

			pool := testCBPool(mockSvc, credentialbrokertypes.StatusReady)
			a.NoError(pool.Remove(context.TODO()))

			err := pool.HandleWait(context.TODO())

			var wait liberrors.ErrWaitResource
			switch {
			case c.wait:
				a.True(errors.As(err, &wait), err)
			case c.getErr != nil && !credentialBrokerIsNotFound(c.getErr):
				a.ErrorIs(err, c.getErr)
				a.False(errors.As(err, &wait))
			default:
				a.NoError(err)
			}
		})
	}
}

// A Failed item gets Remove and then HandleWait in one libnuke pass, and HandleWait's error replaces the
// item's reason, so a failed delete's error must reach the report.
func Test_Mock_CredentialBrokerCredentialProviderPool_HandleWaitReportsRemoveError(t *testing.T) {
	cases := []struct {
		name   string
		out    *credentialbrokercontrol.GetCredentialProviderPoolOutput
		getErr error
		wait   bool
	}{
		{name: "ready", out: testCBPoolStatus(credentialbrokertypes.StatusReady)},
		{name: "failed", out: testCBPoolStatus(credentialbrokertypes.StatusFailed)},
		// Something else is deleting the pool.
		{name: "deleting", out: testCBPoolStatus(credentialbrokertypes.StatusDeleting), wait: true},
		// Gone after all: libnuke's next listing finishes the item.
		{name: "gone", getErr: testCBNotFound("GetCredentialProviderPool")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

			deleteErr := testCBAccessDenied("DeleteCredentialProviderPool")
			gomock.InOrder(
				expectCBPoolEmpty(mockSvc),
				mockSvc.EXPECT().
					DeleteCredentialProviderPool(gomock.Any(), gomock.Any()).
					Return(nil, deleteErr),
				mockSvc.EXPECT().
					GetCredentialProviderPool(gomock.Any(), gomock.Any()).
					Return(c.out, c.getErr),
			)

			pool := testCBPool(mockSvc, credentialbrokertypes.StatusReady)
			a.ErrorIs(pool.Remove(context.TODO()), deleteErr)

			err := pool.HandleWait(context.TODO())

			var wait liberrors.ErrWaitResource
			switch {
			case c.wait:
				a.True(errors.As(err, &wait), err)
			case c.getErr != nil:
				a.NoError(err)
			default:
				a.ErrorIs(err, deleteErr)
				a.ErrorContains(err, "AccessDeniedException")
				a.ErrorContains(err, "status is "+string(c.out.Status))
				a.False(errors.As(err, &wait))
			}
		})
	}
}

// A delete that leaves the pool in DELETING is waited on for credentialBrokerMaxChecks checks. Then the item
// fails, so libnuke calls Remove again, which starts another delete and restarts the checks.
func Test_Mock_CredentialBrokerCredentialProviderPool_HandleWaitChecksCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	expectCBPoolEmpty(mockSvc).Times(2)
	mockSvc.EXPECT().
		DeleteCredentialProviderPool(gomock.Any(), gomock.Any()).
		Return(&credentialbrokercontrol.DeleteCredentialProviderPoolOutput{}, nil).
		Times(2)
	mockSvc.EXPECT().
		GetCredentialProviderPool(gomock.Any(), gomock.Any()).
		Return(testCBPoolStatus(credentialbrokertypes.StatusDeleting), nil).
		Times(credentialBrokerMaxChecks + 2)

	pool := testCBPool(mockSvc, credentialbrokertypes.StatusReady)
	a.NoError(pool.Remove(context.TODO()))

	var wait liberrors.ErrWaitResource
	for range credentialBrokerMaxChecks {
		err := pool.HandleWait(context.TODO())
		a.True(errors.As(err, &wait), err)
	}

	err := pool.HandleWait(context.TODO())
	a.Error(err)
	a.False(errors.As(err, &wait))
	a.ErrorContains(err, "credential provider pool deletion did not finish after 60 checks, status is DELETING")

	a.NoError(pool.Remove(context.TODO()))
	a.Equal(2, pool.deletion.attempts)

	err = pool.HandleWait(context.TODO())
	a.True(errors.As(err, &wait), err)
}

// A pool that the service keeps listing after Get reports it gone is waited on only for
// credentialBrokerMaxChecks checks.
func Test_Mock_CredentialBrokerCredentialProviderPool_HandleWaitNotFoundCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	expectCBPoolEmpty(mockSvc)
	mockSvc.EXPECT().
		DeleteCredentialProviderPool(gomock.Any(), gomock.Any()).
		Return(&credentialbrokercontrol.DeleteCredentialProviderPoolOutput{}, nil)
	mockSvc.EXPECT().
		GetCredentialProviderPool(gomock.Any(), gomock.Any()).
		Return(nil, testCBNotFound("GetCredentialProviderPool")).
		Times(credentialBrokerMaxChecks + 1)

	pool := testCBPool(mockSvc, credentialbrokertypes.StatusReady)
	a.NoError(pool.Remove(context.TODO()))

	for range credentialBrokerMaxChecks {
		a.NoError(pool.HandleWait(context.TODO()))
	}

	err := pool.HandleWait(context.TODO())
	a.ErrorContains(err, "credential provider pool is not found but still listed after 60 checks")
}

// A delete that finishes just after the checks cap. The item fails, and in the next pass libnuke calls
// Remove and then HandleWait. Both find the pool gone, so HandleWait returns nil and libnuke's listing
// finishes the item.
func Test_Mock_CredentialBrokerCredentialProviderPool_HandleWaitNotFoundAfterChecksCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	gomock.InOrder(
		expectCBPoolEmpty(mockSvc),
		mockSvc.EXPECT().
			DeleteCredentialProviderPool(gomock.Any(), gomock.Any()).
			Return(&credentialbrokercontrol.DeleteCredentialProviderPoolOutput{}, nil),
		mockSvc.EXPECT().
			GetCredentialProviderPool(gomock.Any(), gomock.Any()).
			Return(testCBPoolStatus(credentialbrokertypes.StatusDeleting), nil).
			Times(credentialBrokerMaxChecks+1),
		mockSvc.EXPECT().
			ListCredentialProviders(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(nil, testCBNotFound("ListCredentialProviders")),
		mockSvc.EXPECT().
			DeleteCredentialProviderPool(gomock.Any(), gomock.Any()).
			Return(nil, testCBNotFound("DeleteCredentialProviderPool")),
		mockSvc.EXPECT().
			GetCredentialProviderPool(gomock.Any(), gomock.Any()).
			Return(nil, testCBNotFound("GetCredentialProviderPool")),
	)

	pool := testCBPool(mockSvc, credentialbrokertypes.StatusDeleting)
	a.NoError(pool.Remove(context.TODO()))

	var wait liberrors.ErrWaitResource
	for range credentialBrokerMaxChecks {
		a.True(errors.As(pool.HandleWait(context.TODO()), &wait))
	}

	err := pool.HandleWait(context.TODO())
	a.ErrorContains(err, "credential provider pool deletion did not finish after 60 checks")
	a.False(errors.As(err, &wait))

	a.NoError(pool.Remove(context.TODO()))
	a.NoError(pool.HandleWait(context.TODO()))
	a.Equal(1, pool.deletion.attempts)
}

// A pool that still contains providers isn't deleted, but if something else is deleting it, HandleWait
// waits, so libnuke gives the item only HandleWait from then on. If Get then reports the pool gone while
// libnuke keeps listing it, those checks are capped too, and the error still says why Remove failed.
func Test_Mock_CredentialBrokerCredentialProviderPool_HandleWaitNotFoundAfterRemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	// No delete is started: DeleteCredentialProviderPool has no expectation.
	gomock.InOrder(
		mockSvc.EXPECT().
			ListCredentialProviders(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(&credentialbrokercontrol.ListCredentialProvidersOutput{
				Items: []credentialbrokertypes.CredentialProviderSummary{{CredentialProviderId: ptr.String(testCBProviderID1)}},
			}, nil),
		mockSvc.EXPECT().
			GetCredentialProviderPool(gomock.Any(), gomock.Any()).
			Return(testCBPoolStatus(credentialbrokertypes.StatusDeleting), nil),
		mockSvc.EXPECT().
			GetCredentialProviderPool(gomock.Any(), gomock.Any()).
			Return(nil, testCBNotFound("GetCredentialProviderPool")).
			Times(credentialBrokerMaxChecks+1),
	)

	pool := testCBPool(mockSvc, credentialbrokertypes.StatusReady)
	a.ErrorIs(pool.Remove(context.TODO()), errCredentialBrokerPoolNotEmpty)

	var wait liberrors.ErrWaitResource
	a.True(errors.As(pool.HandleWait(context.TODO()), &wait))

	for range credentialBrokerMaxChecks {
		a.NoError(pool.HandleWait(context.TODO()))
	}

	err := pool.HandleWait(context.TODO())
	a.ErrorIs(err, errCredentialBrokerPoolNotEmpty)
	a.ErrorContains(err, "credential provider pool is not found but still listed after 60 checks")
	a.False(errors.As(err, &wait))
}

// A delete that the service accepts but that never finishes is started at most
// credentialBrokerMaxDeleteAttempts times. After that Remove and HandleWait both return the same plain
// error, so the item stays failed and the run can end.
func Test_Mock_CredentialBrokerCredentialProviderPool_RemoveAttemptsCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	// No further delete is started after the last attempt: neither call has an expectation left.
	expectCBPoolEmpty(mockSvc).Times(credentialBrokerMaxDeleteAttempts)
	mockSvc.EXPECT().
		DeleteCredentialProviderPool(gomock.Any(), gomock.Any()).
		Return(&credentialbrokercontrol.DeleteCredentialProviderPoolOutput{}, nil).
		Times(credentialBrokerMaxDeleteAttempts)
	mockSvc.EXPECT().
		GetCredentialProviderPool(gomock.Any(), gomock.Any()).
		Return(testCBPoolStatus(credentialbrokertypes.StatusDeleting), nil).
		AnyTimes()

	pool := testCBPool(mockSvc, credentialbrokertypes.StatusReady)

	var hold liberrors.ErrHoldResource
	var wait liberrors.ErrWaitResource

	for range credentialBrokerMaxDeleteAttempts {
		a.NoError(pool.Remove(context.TODO()))

		for range credentialBrokerMaxChecks {
			a.True(errors.As(pool.HandleWait(context.TODO()), &wait))
		}

		err := pool.HandleWait(context.TODO())
		a.Error(err)
		a.False(errors.As(err, &wait))
	}

	capMsg := fmt.Sprintf("credential provider pool deletion did not complete after %d attempts",
		credentialBrokerMaxDeleteAttempts)

	capErr := pool.Remove(context.TODO())
	a.ErrorContains(capErr, capMsg)
	a.False(errors.As(capErr, &hold))

	// HandleWait's error becomes the item's reason, so it must carry the cap.
	err := pool.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.ErrorContains(err, "status is DELETING")
	a.False(errors.As(err, &wait))

	// The next pass gives the same result.
	again := pool.Remove(context.TODO())
	a.ErrorContains(again, capMsg)
	a.ErrorIs(pool.HandleWait(context.TODO()), again)
	a.Equal(credentialBrokerMaxDeleteAttempts, pool.deletion.attempts)
}
