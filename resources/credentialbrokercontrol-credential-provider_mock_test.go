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

const (
	testCBPoolID1     = "pool1"
	testCBPoolID2     = "pool2"
	testCBPoolID3     = "pool3"
	testCBPoolARN1    = "arn:aws:credentialbroker:us-east-2:012345678901:credentialproviderpool/pool1"
	testCBPoolARN2    = "arn:aws:credentialbroker:us-east-2:012345678901:credentialproviderpool/pool2"
	testCBPoolARN3    = "arn:aws:credentialbroker:us-east-2:012345678901:credentialproviderpool/pool3"
	testCBProviderID1 = "provider1"
	testCBProviderID2 = "provider2"
	testCBProviderID3 = "provider3"

	testCBProviderARN1 = testCBPoolARN1 + "/credentialprovider/provider1"
	testCBProviderARN2 = testCBPoolARN1 + "/credentialprovider/provider2"
	testCBProviderARN3 = testCBPoolARN1 + "/credentialprovider/provider3"
)

// testCBProvider returns a provider listed with the given status, backed by mockSvc.
func testCBProvider(mockSvc CredentialBrokerControlAPI, status credentialbrokertypes.ProviderStatus) *CredentialBrokerCredentialProvider {
	return &CredentialBrokerCredentialProvider{
		svc:    mockSvc,
		ID:     ptr.String(testCBProviderID1),
		ARN:    ptr.String(testCBProviderARN1),
		Name:   ptr.String("provider-1"),
		PoolID: ptr.String(testCBPoolID1),
		Status: status,
	}
}

func testCBProviderStatus(status credentialbrokertypes.ProviderStatus) *credentialbrokercontrol.GetCredentialProviderOutput {
	return &credentialbrokercontrol.GetCredentialProviderOutput{Status: status}
}

func Test_Mock_CredentialBrokerCredentialProvider_List(t *testing.T) {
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
					},
				},
				NextToken: ptr.String("pools-2"),
			}, nil),
		mockSvc.EXPECT().
			ListCredentialProviders(gomock.Any(), gomock.Eq(&credentialbrokercontrol.ListCredentialProvidersInput{
				CredentialProviderPoolIdentifier: ptr.String(testCBPoolID1),
				MaxResults:                       ptr.Int32(20),
			}), gomock.Any()).
			Return(&credentialbrokercontrol.ListCredentialProvidersOutput{
				Items: []credentialbrokertypes.CredentialProviderSummary{
					{
						CredentialProviderId:     ptr.String(testCBProviderID1),
						CredentialProviderArn:    ptr.String(testCBProviderARN1),
						CredentialProviderPoolId: ptr.String(testCBPoolID1),
						Name:                     ptr.String("provider-1"),
						ProviderType:             credentialbrokertypes.ProviderTypeOauth,
						Status:                   credentialbrokertypes.ProviderStatusReady,
						CreatedAt:                &created,
						UpdatedAt:                &updated,
					},
				},
				NextToken: ptr.String("providers-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&credentialbrokercontrol.ListTagsForResourceInput{
				ResourceArn: ptr.String(testCBProviderARN1),
			})).
			Return(&credentialbrokercontrol.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListCredentialProviders(gomock.Any(), gomock.Eq(&credentialbrokercontrol.ListCredentialProvidersInput{
				CredentialProviderPoolIdentifier: ptr.String(testCBPoolID1),
				MaxResults:                       ptr.Int32(20),
				NextToken:                        ptr.String("providers-2"),
			}), gomock.Any()).
			Return(&credentialbrokercontrol.ListCredentialProvidersOutput{
				Items: []credentialbrokertypes.CredentialProviderSummary{
					{
						// A provider whose delete failed stays in DELETING so the delete can be retried. It is
						// listed like any other.
						CredentialProviderId:     ptr.String(testCBProviderID2),
						CredentialProviderArn:    ptr.String(testCBProviderARN2),
						CredentialProviderPoolId: ptr.String(testCBPoolID1),
						Name:                     ptr.String("provider-2"),
						ProviderType:             credentialbrokertypes.ProviderTypeApiKey,
						Status:                   credentialbrokertypes.ProviderStatusDeleting,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&credentialbrokercontrol.ListTagsForResourceInput{
				ResourceArn: ptr.String(testCBProviderARN2),
			})).
			Return(&credentialbrokercontrol.ListTagsForResourceOutput{
				Tags: map[string]string{},
			}, nil),
		mockSvc.EXPECT().
			ListCredentialProviderPools(gomock.Any(), gomock.Eq(&credentialbrokercontrol.ListCredentialProviderPoolsInput{
				MaxResults: ptr.Int32(20),
				NextToken:  ptr.String("pools-2"),
			}), gomock.Any()).
			Return(&credentialbrokercontrol.ListCredentialProviderPoolsOutput{
				Items: []credentialbrokertypes.CredentialProviderPoolSummary{
					{
						CredentialProviderPoolId:  ptr.String(testCBPoolID2),
						CredentialProviderPoolArn: ptr.String(testCBPoolARN2),
						Name:                      ptr.String("pool-2"),
						Status:                    credentialbrokertypes.StatusDeleting,
					},
					{
						CredentialProviderPoolId:  ptr.String(testCBPoolID3),
						CredentialProviderPoolArn: ptr.String(testCBPoolARN3),
						Name:                      ptr.String("pool-3"),
						Status:                    credentialbrokertypes.StatusReady,
					},
				},
			}, nil),
		// The second pool is gone by the time its providers are listed, so it has none.
		mockSvc.EXPECT().
			ListCredentialProviders(gomock.Any(), gomock.Eq(&credentialbrokercontrol.ListCredentialProvidersInput{
				CredentialProviderPoolIdentifier: ptr.String(testCBPoolID2),
				MaxResults:                       ptr.Int32(20),
			}), gomock.Any()).
			Return(nil, testCBNotFound("ListCredentialProviders")),
		mockSvc.EXPECT().
			ListCredentialProviders(gomock.Any(), gomock.Eq(&credentialbrokercontrol.ListCredentialProvidersInput{
				CredentialProviderPoolIdentifier: ptr.String(testCBPoolID3),
				MaxResults:                       ptr.Int32(20),
			}), gomock.Any()).
			Return(&credentialbrokercontrol.ListCredentialProvidersOutput{
				Items: []credentialbrokertypes.CredentialProviderSummary{
					{
						CredentialProviderId:     ptr.String(testCBProviderID3),
						CredentialProviderArn:    ptr.String(testCBProviderARN3),
						CredentialProviderPoolId: ptr.String(testCBPoolID3),
						Name:                     ptr.String("provider-1"),
						ProviderType:             credentialbrokertypes.ProviderTypeApiKey,
						Status:                   credentialbrokertypes.ProviderStatusCreating,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&credentialbrokercontrol.ListTagsForResourceInput{
				ResourceArn: ptr.String(testCBProviderARN3),
			})).
			Return(&credentialbrokercontrol.ListTagsForResourceOutput{}, nil),
	)

	lister := &CredentialBrokerCredentialProviderLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 3)

	first := resources[0].(*CredentialBrokerCredentialProvider)
	a.Equal(testCBProviderID1, *first.ID)
	a.Equal(testCBProviderARN1, *first.ARN)
	a.Equal("provider-1", *first.Name)
	a.Equal(testCBPoolID1, *first.PoolID)
	a.Equal("pool-1", *first.PoolName)
	a.Equal(credentialbrokertypes.ProviderTypeOauth, first.ProviderType)
	a.Equal(credentialbrokertypes.ProviderStatusReady, first.Status)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	second := resources[1].(*CredentialBrokerCredentialProvider)
	a.Equal(testCBProviderID2, *second.ID)
	a.Equal(credentialbrokertypes.ProviderTypeApiKey, second.ProviderType)
	a.Equal(credentialbrokertypes.ProviderStatusDeleting, second.Status)
	a.Empty(second.Tags)

	// Provider names are only unique within a pool.
	third := resources[2].(*CredentialBrokerCredentialProvider)
	a.Equal("provider-1", *third.Name)
	a.Equal(testCBPoolID3, *third.PoolID)
	a.Equal("pool-3", *third.PoolName)
	a.Equal(credentialbrokertypes.ProviderStatusCreating, third.Status)
	a.NotEqual(*first.ARN, *third.ARN)
}

func Test_Mock_CredentialBrokerCredentialProvider_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	lister := &CredentialBrokerCredentialProviderLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), credentialBrokerUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_CredentialBrokerCredentialProvider_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	mockSvc.EXPECT().
		ListCredentialProviderPools(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&credentialbrokercontrol.ListCredentialProviderPoolsOutput{
			Items: []credentialbrokertypes.CredentialProviderPoolSummary{
				{CredentialProviderPoolId: ptr.String(testCBPoolID1), Name: ptr.String("pool-1")},
			},
		}, nil)
	mockSvc.EXPECT().
		ListCredentialProviders(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&credentialbrokercontrol.ListCredentialProvidersOutput{
			Items: []credentialbrokertypes.CredentialProviderSummary{
				{
					CredentialProviderId:  ptr.String(testCBProviderID1),
					CredentialProviderArn: ptr.String(testCBProviderARN1),
					Name:                  ptr.String("provider-1"),
				},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testCBAccessDenied("ListTagsForResource"))

	lister := &CredentialBrokerCredentialProviderLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	provider := resources[0].(*CredentialBrokerCredentialProvider)
	a.Equal("provider-1", *provider.Name)
	a.Nil(provider.Tags)
}

func Test_Mock_CredentialBrokerCredentialProvider_ListError(t *testing.T) {
	cases := []struct {
		name        string
		poolsErr    error
		providerErr error
	}{
		{name: "pools", poolsErr: testCBAccessDenied("ListCredentialProviderPools")},
		{name: "providers", providerErr: testCBThrottled("ListCredentialProviders")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

			listErr := c.poolsErr
			if c.poolsErr != nil {
				mockSvc.EXPECT().
					ListCredentialProviderPools(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(nil, c.poolsErr)
			} else {
				listErr = c.providerErr
				mockSvc.EXPECT().
					ListCredentialProviderPools(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(&credentialbrokercontrol.ListCredentialProviderPoolsOutput{
						Items: []credentialbrokertypes.CredentialProviderPoolSummary{
							{CredentialProviderPoolId: ptr.String(testCBPoolID1)},
						},
					}, nil)
				mockSvc.EXPECT().
					ListCredentialProviders(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(nil, c.providerErr)
			}

			lister := &CredentialBrokerCredentialProviderLister{
				svc: mockSvc,
			}

			resources, err := lister.List(context.TODO(), testListerOpts)
			a.ErrorIs(err, listErr)
			a.Nil(resources)

			// Errors stay visible: only a region the service isn't in is skipped.
			var skip liberrors.ErrSkipRequest
			a.False(errors.As(err, &skip))
		})
	}
}

// A provider whose delete failed stays in DELETING so that the delete can be retried. Filtering it would mark
// it finished and hide it, so the type has no Filter.
func Test_Mock_CredentialBrokerCredentialProvider_NoFilter(t *testing.T) {
	var provider resource.Resource = &CredentialBrokerCredentialProvider{}

	_, ok := provider.(resource.Filter)
	assert.False(t, ok)
}

func Test_Mock_CredentialBrokerCredentialProvider_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)
	provider := &CredentialBrokerCredentialProvider{
		ID:           ptr.String(testCBProviderID1),
		ARN:          ptr.String(testCBProviderARN1),
		Name:         ptr.String("provider-1"),
		PoolID:       ptr.String(testCBPoolID1),
		PoolName:     ptr.String("pool-1"),
		ProviderType: credentialbrokertypes.ProviderTypeApiKey,
		Status:       credentialbrokertypes.ProviderStatusFailed,
		CreatedAt:    &created,
		UpdatedAt:    &updated,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := provider.Properties()

	a.Equal(testCBProviderID1, props.Get("ID"))
	a.Equal(testCBProviderARN1, props.Get("ARN"))
	a.Equal("provider-1", props.Get("Name"))
	a.Equal(testCBPoolID1, props.Get("PoolID"))
	a.Equal("pool-1", props.Get("PoolName"))
	a.Equal("API_KEY", props.Get("ProviderType"))
	a.Equal("FAILED", props.Get("Status"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(updated.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("provider-1", provider.String())
}

func Test_Mock_CredentialBrokerCredentialProvider_StringNil(t *testing.T) {
	assert.Equal(t, "", (&CredentialBrokerCredentialProvider{}).String())
}

func Test_Mock_CredentialBrokerCredentialProvider_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	// The delete takes IDs, not ARNs.
	mockSvc.EXPECT().
		DeleteCredentialProvider(gomock.Any(), gomock.Eq(&credentialbrokercontrol.DeleteCredentialProviderInput{
			CredentialProviderPoolIdentifier: ptr.String(testCBPoolID1),
			CredentialProviderIdentifier:     ptr.String(testCBProviderID1),
		})).
		Return(&credentialbrokercontrol.DeleteCredentialProviderOutput{
			Status: credentialbrokertypes.ProviderStatusDeleting,
		}, nil)

	provider := testCBProvider(mockSvc, credentialbrokertypes.ProviderStatusReady)

	a.NoError(provider.Remove(context.TODO()))
	a.Equal(1, provider.deletion.attempts)
}

// A provider listed in any status but CREATING that isn't found is already gone.
func Test_Mock_CredentialBrokerCredentialProvider_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteCredentialProvider(gomock.Any(), gomock.Any()).
			Return(nil, testCBNotFound("DeleteCredentialProvider")),
		mockSvc.EXPECT().
			GetCredentialProvider(gomock.Any(), gomock.Eq(&credentialbrokercontrol.GetCredentialProviderInput{
				CredentialProviderPoolIdentifier: ptr.String(testCBPoolID1),
				CredentialProviderIdentifier:     ptr.String(testCBProviderID1),
			})).
			Return(nil, testCBNotFound("GetCredentialProvider")),
	)

	provider := testCBProvider(mockSvc, credentialbrokertypes.ProviderStatusDeleting)

	a.NoError(provider.Remove(context.TODO()))
	a.Equal(0, provider.deletion.attempts)

	// libnuke then lists the providers again to confirm it is gone.
	a.NoError(provider.HandleWait(context.TODO()))
}

// Not found can also mean still being created, so a provider listed as CREATING holds instead of counting
// as removed, and only for credentialBrokerMaxChecks passes.
func Test_Mock_CredentialBrokerCredentialProvider_RemoveNotFoundWhileCreating(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	mockSvc.EXPECT().
		DeleteCredentialProvider(gomock.Any(), gomock.Any()).
		Return(nil, testCBNotFound("DeleteCredentialProvider")).
		Times(credentialBrokerMaxChecks + 1)

	provider := testCBProvider(mockSvc, credentialbrokertypes.ProviderStatusCreating)

	var hold liberrors.ErrHoldResource
	for range credentialBrokerMaxChecks {
		err := provider.Remove(context.TODO())
		a.True(errors.As(err, &hold), err)

		// A held item that had failed still gets HandleWait. It returns nil without an API call, so the
		// item stays held.
		a.NoError(provider.HandleWait(context.TODO()))
	}

	err := provider.Remove(context.TODO())
	a.Error(err)
	a.False(errors.As(err, &hold))
	a.ErrorContains(err, fmt.Sprintf("did not settle after %d checks", credentialBrokerMaxChecks))
	a.True(credentialBrokerIsNotFound(err))
	a.Equal(0, provider.deletion.attempts)
}

func Test_Mock_CredentialBrokerCredentialProvider_RemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	// Only a conflict reads the status; any other error is returned without further calls.
	deleteErr := testCBAccessDenied("DeleteCredentialProvider")
	mockSvc.EXPECT().
		DeleteCredentialProvider(gomock.Any(), gomock.Any()).
		Return(nil, deleteErr)

	provider := testCBProvider(mockSvc, credentialbrokertypes.ProviderStatusReady)

	err := provider.Remove(context.TODO())
	a.ErrorIs(err, deleteErr)
	a.Equal(0, provider.deletion.attempts)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
}

// On a conflict, the provider's status decides: a transition that ends on its own holds, a delete already in
// progress counts as started, and anything else is a plain error to be retried.
func Test_Mock_CredentialBrokerCredentialProvider_RemoveConflict(t *testing.T) {
	cases := []struct {
		name     string
		listed   credentialbrokertypes.ProviderStatus
		status   credentialbrokertypes.ProviderStatus
		getErr   error
		hold     bool
		started  bool
		conflict bool
	}{
		{name: "creating", status: credentialbrokertypes.ProviderStatusCreating, hold: true},
		{name: "updating", status: credentialbrokertypes.ProviderStatusUpdating, hold: true},
		{name: "deleting", status: credentialbrokertypes.ProviderStatusDeleting, started: true},
		{name: "ready", status: credentialbrokertypes.ProviderStatusReady, conflict: true},
		{name: "failed", status: credentialbrokertypes.ProviderStatusFailed, conflict: true},
		{name: "unknown status", status: credentialbrokertypes.ProviderStatus("NEW_STATUS"), conflict: true},
		{name: "gone", getErr: testCBNotFound("GetCredentialProvider")},
		{
			name:   "not found while creating",
			listed: credentialbrokertypes.ProviderStatusCreating,
			getErr: testCBNotFound("GetCredentialProvider"),
			hold:   true,
		},
		{name: "get error", getErr: testCBThrottled("GetCredentialProvider"), conflict: true},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

			deleteErr := testCBConflict("DeleteCredentialProvider")
			var getOut *credentialbrokercontrol.GetCredentialProviderOutput
			if c.getErr == nil {
				getOut = testCBProviderStatus(c.status)
			}

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteCredentialProvider(gomock.Any(), gomock.Any()).
					Return(nil, deleteErr),
				mockSvc.EXPECT().
					GetCredentialProvider(gomock.Any(), gomock.Any()).
					Return(getOut, c.getErr),
			)

			listed := c.listed
			if listed == "" {
				listed = credentialbrokertypes.ProviderStatusReady
			}
			provider := testCBProvider(mockSvc, listed)

			err := provider.Remove(context.TODO())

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
				a.Equal(1, provider.deletion.attempts)
			} else {
				a.Equal(0, provider.deletion.attempts)
			}
		})
	}
}

// A provider that stays in a transition holds only for credentialBrokerMaxChecks passes, then fails.
func Test_Mock_CredentialBrokerCredentialProvider_RemoveHoldCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	deleteErr := testCBConflict("DeleteCredentialProvider")
	mockSvc.EXPECT().
		DeleteCredentialProvider(gomock.Any(), gomock.Any()).
		Return(nil, deleteErr).
		Times(credentialBrokerMaxChecks + 1)
	mockSvc.EXPECT().
		GetCredentialProvider(gomock.Any(), gomock.Any()).
		Return(testCBProviderStatus(credentialbrokertypes.ProviderStatusUpdating), nil).
		Times(credentialBrokerMaxChecks + 1)

	provider := testCBProvider(mockSvc, credentialbrokertypes.ProviderStatusReady)

	var hold liberrors.ErrHoldResource
	for range credentialBrokerMaxChecks {
		err := provider.Remove(context.TODO())
		a.True(errors.As(err, &hold), err)
	}

	err := provider.Remove(context.TODO())
	a.ErrorIs(err, deleteErr)
	a.False(errors.As(err, &hold))
	a.ErrorContains(err, "credential provider did not settle after 60 checks, status is UPDATING")
}

// HandleWait after a delete the service accepted.
func Test_Mock_CredentialBrokerCredentialProvider_HandleWait(t *testing.T) {
	cases := []struct {
		name   string
		out    *credentialbrokercontrol.GetCredentialProviderOutput
		getErr error
		wait   bool
	}{
		{name: "gone", getErr: testCBNotFound("GetCredentialProvider")},
		{name: "deleting", out: testCBProviderStatus(credentialbrokertypes.ProviderStatusDeleting), wait: true},
		// Right after a delete, the status may not show it yet.
		{name: "ready", out: testCBProviderStatus(credentialbrokertypes.ProviderStatusReady), wait: true},
		{name: "get error", getErr: testCBThrottled("GetCredentialProvider")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteCredentialProvider(gomock.Any(), gomock.Any()).
					Return(&credentialbrokercontrol.DeleteCredentialProviderOutput{}, nil),
				mockSvc.EXPECT().
					GetCredentialProvider(gomock.Any(), gomock.Eq(&credentialbrokercontrol.GetCredentialProviderInput{
						CredentialProviderPoolIdentifier: ptr.String(testCBPoolID1),
						CredentialProviderIdentifier:     ptr.String(testCBProviderID1),
					})).
					Return(c.out, c.getErr),
			)

			provider := testCBProvider(mockSvc, credentialbrokertypes.ProviderStatusReady)
			a.NoError(provider.Remove(context.TODO()))

			err := provider.HandleWait(context.TODO())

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
func Test_Mock_CredentialBrokerCredentialProvider_HandleWaitReportsRemoveError(t *testing.T) {
	cases := []struct {
		name   string
		out    *credentialbrokercontrol.GetCredentialProviderOutput
		getErr error
		wait   bool
	}{
		{name: "ready", out: testCBProviderStatus(credentialbrokertypes.ProviderStatusReady)},
		{name: "failed", out: testCBProviderStatus(credentialbrokertypes.ProviderStatusFailed)},
		// Something else is deleting the provider.
		{name: "deleting", out: testCBProviderStatus(credentialbrokertypes.ProviderStatusDeleting), wait: true},
		// Gone after all: libnuke's next listing finishes the item.
		{name: "gone", getErr: testCBNotFound("GetCredentialProvider")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

			deleteErr := testCBAccessDenied("DeleteCredentialProvider")
			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteCredentialProvider(gomock.Any(), gomock.Any()).
					Return(nil, deleteErr),
				mockSvc.EXPECT().
					GetCredentialProvider(gomock.Any(), gomock.Any()).
					Return(c.out, c.getErr),
			)

			provider := testCBProvider(mockSvc, credentialbrokertypes.ProviderStatusReady)
			a.ErrorIs(provider.Remove(context.TODO()), deleteErr)

			err := provider.HandleWait(context.TODO())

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

// A delete that leaves the provider in DELETING is waited on for credentialBrokerMaxChecks checks. Then the
// item fails, so libnuke calls Remove again, which starts another delete and restarts the checks.
func Test_Mock_CredentialBrokerCredentialProvider_HandleWaitChecksCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	mockSvc.EXPECT().
		DeleteCredentialProvider(gomock.Any(), gomock.Any()).
		Return(&credentialbrokercontrol.DeleteCredentialProviderOutput{}, nil).
		Times(2)
	mockSvc.EXPECT().
		GetCredentialProvider(gomock.Any(), gomock.Any()).
		Return(testCBProviderStatus(credentialbrokertypes.ProviderStatusDeleting), nil).
		Times(credentialBrokerMaxChecks + 2)

	provider := testCBProvider(mockSvc, credentialbrokertypes.ProviderStatusReady)
	a.NoError(provider.Remove(context.TODO()))

	var wait liberrors.ErrWaitResource
	for range credentialBrokerMaxChecks {
		err := provider.HandleWait(context.TODO())
		a.True(errors.As(err, &wait), err)
	}

	err := provider.HandleWait(context.TODO())
	a.Error(err)
	a.False(errors.As(err, &wait))
	a.ErrorContains(err, "credential provider deletion did not finish after 60 checks, status is DELETING")

	a.NoError(provider.Remove(context.TODO()))
	a.Equal(2, provider.deletion.attempts)

	err = provider.HandleWait(context.TODO())
	a.True(errors.As(err, &wait), err)
}

// A provider that the service keeps listing after Get reports it gone is waited on only for
// credentialBrokerMaxChecks checks.
func Test_Mock_CredentialBrokerCredentialProvider_HandleWaitNotFoundCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	mockSvc.EXPECT().
		DeleteCredentialProvider(gomock.Any(), gomock.Any()).
		Return(&credentialbrokercontrol.DeleteCredentialProviderOutput{}, nil)
	mockSvc.EXPECT().
		GetCredentialProvider(gomock.Any(), gomock.Any()).
		Return(nil, testCBNotFound("GetCredentialProvider")).
		Times(credentialBrokerMaxChecks + 1)

	provider := testCBProvider(mockSvc, credentialbrokertypes.ProviderStatusReady)
	a.NoError(provider.Remove(context.TODO()))

	for range credentialBrokerMaxChecks {
		a.NoError(provider.HandleWait(context.TODO()))
	}

	err := provider.HandleWait(context.TODO())
	a.ErrorContains(err, "credential provider is not found but still listed after 60 checks")
}

// A delete that finishes just after the checks cap. The item fails, and in the next pass libnuke calls
// Remove and then HandleWait. Both find the provider gone, so HandleWait returns nil and libnuke's listing
// finishes the item.
func Test_Mock_CredentialBrokerCredentialProvider_HandleWaitNotFoundAfterChecksCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteCredentialProvider(gomock.Any(), gomock.Any()).
			Return(&credentialbrokercontrol.DeleteCredentialProviderOutput{}, nil),
		mockSvc.EXPECT().
			GetCredentialProvider(gomock.Any(), gomock.Any()).
			Return(testCBProviderStatus(credentialbrokertypes.ProviderStatusDeleting), nil).
			Times(credentialBrokerMaxChecks+1),
		mockSvc.EXPECT().
			DeleteCredentialProvider(gomock.Any(), gomock.Any()).
			Return(nil, testCBNotFound("DeleteCredentialProvider")),
		mockSvc.EXPECT().
			GetCredentialProvider(gomock.Any(), gomock.Any()).
			Return(nil, testCBNotFound("GetCredentialProvider")),
	)

	provider := testCBProvider(mockSvc, credentialbrokertypes.ProviderStatusDeleting)
	a.NoError(provider.Remove(context.TODO()))

	var wait liberrors.ErrWaitResource
	for range credentialBrokerMaxChecks {
		a.True(errors.As(provider.HandleWait(context.TODO()), &wait))
	}

	err := provider.HandleWait(context.TODO())
	a.ErrorContains(err, "credential provider deletion did not finish after 60 checks")
	a.False(errors.As(err, &wait))

	a.NoError(provider.Remove(context.TODO()))
	a.NoError(provider.HandleWait(context.TODO()))
	a.Equal(1, provider.deletion.attempts)
}

// A delete that failed, for a provider that something else is deleting, makes HandleWait wait, so libnuke
// gives the item only HandleWait from then on. If Get then reports the provider gone while libnuke keeps
// listing it, those checks are capped too, and the error still carries the failed delete.
func Test_Mock_CredentialBrokerCredentialProvider_HandleWaitNotFoundAfterRemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	deleteErr := testCBThrottled("DeleteCredentialProvider")
	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteCredentialProvider(gomock.Any(), gomock.Any()).
			Return(nil, deleteErr),
		mockSvc.EXPECT().
			GetCredentialProvider(gomock.Any(), gomock.Any()).
			Return(testCBProviderStatus(credentialbrokertypes.ProviderStatusDeleting), nil),
		mockSvc.EXPECT().
			GetCredentialProvider(gomock.Any(), gomock.Any()).
			Return(nil, testCBNotFound("GetCredentialProvider")).
			Times(credentialBrokerMaxChecks+1),
	)

	provider := testCBProvider(mockSvc, credentialbrokertypes.ProviderStatusReady)
	a.ErrorIs(provider.Remove(context.TODO()), deleteErr)

	var wait liberrors.ErrWaitResource
	a.True(errors.As(provider.HandleWait(context.TODO()), &wait))

	for range credentialBrokerMaxChecks {
		a.NoError(provider.HandleWait(context.TODO()))
	}

	err := provider.HandleWait(context.TODO())
	a.ErrorIs(err, deleteErr)
	a.ErrorContains(err, "credential provider is not found but still listed after 60 checks")
	a.False(errors.As(err, &wait))
}

// A delete that the service accepts but that never finishes is started at most
// credentialBrokerMaxDeleteAttempts times. After that Remove and HandleWait both return the same plain
// error, so the item stays failed and the run can end.
func Test_Mock_CredentialBrokerCredentialProvider_RemoveAttemptsCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_credentialbrokercontrol.NewMockCredentialBrokerControlAPI(ctrl)

	// No further delete is started after the last attempt: DeleteCredentialProvider has no expectation left.
	mockSvc.EXPECT().
		DeleteCredentialProvider(gomock.Any(), gomock.Any()).
		Return(&credentialbrokercontrol.DeleteCredentialProviderOutput{}, nil).
		Times(credentialBrokerMaxDeleteAttempts)
	mockSvc.EXPECT().
		GetCredentialProvider(gomock.Any(), gomock.Any()).
		Return(testCBProviderStatus(credentialbrokertypes.ProviderStatusDeleting), nil).
		AnyTimes()

	provider := testCBProvider(mockSvc, credentialbrokertypes.ProviderStatusReady)

	var hold liberrors.ErrHoldResource
	var wait liberrors.ErrWaitResource

	for range credentialBrokerMaxDeleteAttempts {
		a.NoError(provider.Remove(context.TODO()))

		for range credentialBrokerMaxChecks {
			a.True(errors.As(provider.HandleWait(context.TODO()), &wait))
		}

		err := provider.HandleWait(context.TODO())
		a.Error(err)
		a.False(errors.As(err, &wait))
	}

	capMsg := fmt.Sprintf("credential provider deletion did not complete after %d attempts", credentialBrokerMaxDeleteAttempts)

	capErr := provider.Remove(context.TODO())
	a.ErrorContains(capErr, capMsg)
	a.False(errors.As(capErr, &hold))

	// HandleWait's error becomes the item's reason, so it must carry the cap.
	err := provider.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.ErrorContains(err, "status is DELETING")
	a.False(errors.As(err, &wait))

	// The next pass gives the same result.
	again := provider.Remove(context.TODO())
	a.ErrorContains(again, capMsg)
	a.ErrorIs(provider.HandleWait(context.TODO()), again)
	a.Equal(credentialBrokerMaxDeleteAttempts, provider.deletion.attempts)
}
