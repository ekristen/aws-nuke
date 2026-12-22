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

	"github.com/aws/aws-sdk-go-v2/service/assurance"
	assurancetypes "github.com/aws/aws-sdk-go-v2/service/assurance/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/unique"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_assurance"
)

const (
	testAssuranceInviteeID1 = "111111111111"
	testAssuranceInviteeID2 = "222222222222"
)

func Test_Mock_AssuranceInvitation_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)
	expires := time.Date(2026, 1, 9, 3, 4, 5, 0, time.UTC)

	gomock.InOrder(
		expectAssuranceEnvironments(mockSvc,
			testAssuranceEnv(testAssuranceEnvARN1, "env-1"),
			testAssuranceEnv(testAssuranceEnvARN2, "env-2"),
		),
		mockSvc.EXPECT().
			ListOutboundInvitations(gomock.Any(), gomock.Eq(&assurance.ListOutboundInvitationsInput{
				EnvironmentArn: ptr.String(testAssuranceEnvARN1),
				MaxResults:     ptr.Int32(1000),
			}), gomock.Any()).
			Return(&assurance.ListOutboundInvitationsOutput{
				InvitationSummaries: []assurancetypes.InvitationSummary{
					{
						InviteeAccountId: ptr.String(testAssuranceInviteeID1),
						Status:           assurancetypes.InvitationStatusPending,
						ExpiresAt:        &expires,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListOutboundInvitations(gomock.Any(), gomock.Eq(&assurance.ListOutboundInvitationsInput{
				EnvironmentArn: ptr.String(testAssuranceEnvARN1),
				MaxResults:     ptr.Int32(1000),
				NextToken:      ptr.String("page-2"),
			}), gomock.Any()).
			Return(&assurance.ListOutboundInvitationsOutput{
				InvitationSummaries: []assurancetypes.InvitationSummary{
					{
						InviteeAccountId: ptr.String(testAssuranceInviteeID2),
						Status:           assurancetypes.InvitationStatusRevoked,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListOutboundInvitations(gomock.Any(), gomock.Eq(&assurance.ListOutboundInvitationsInput{
				EnvironmentArn: ptr.String(testAssuranceEnvARN2),
				MaxResults:     ptr.Int32(1000),
			}), gomock.Any()).
			Return(&assurance.ListOutboundInvitationsOutput{
				InvitationSummaries: []assurancetypes.InvitationSummary{
					{
						InviteeAccountId: ptr.String(testAssuranceInviteeID1),
						Status:           assurancetypes.InvitationStatusActive,
					},
				},
			}, nil),
	)

	lister := &AssuranceInvitationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), assuranceTestOpts)
	a.Nil(err)
	a.Len(resources, 3)

	first := resources[0].(*AssuranceInvitation)
	a.Equal(testAssuranceInviteeID1, *first.InviteeAccountID)
	a.Equal(assurancetypes.InvitationStatusPending, first.Status)
	a.Equal(expires, *first.ExpiresAt)
	a.Equal(testAssuranceEnvARN1, *first.EnvironmentARN)
	a.Equal("env-1", *first.EnvironmentName)
	a.Nil(first.Filter())

	// Revoked invitations are listed, and then filtered.
	second := resources[1].(*AssuranceInvitation)
	a.Equal(assurancetypes.InvitationStatusRevoked, second.Status)
	a.Error(second.Filter())

	third := resources[2].(*AssuranceInvitation)
	a.Equal(testAssuranceInviteeID1, *third.InviteeAccountID)
	a.Equal(testAssuranceEnvARN2, *third.EnvironmentARN)

	// Invitations to the same account from different environments are different resources.
	a.NotEqual(*unique.FromStruct(first), *unique.FromStruct(third))
}

func Test_Mock_AssuranceInvitation_ListParentNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	gomock.InOrder(
		expectAssuranceEnvironments(mockSvc,
			testAssuranceEnv(testAssuranceEnvARN1, "env-1"),
			testAssuranceEnv(testAssuranceEnvARN2, "env-2"),
		),
		mockSvc.EXPECT().
			ListOutboundInvitations(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(nil, testAssuranceNotFound),
		mockSvc.EXPECT().
			ListOutboundInvitations(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(&assurance.ListOutboundInvitationsOutput{
				InvitationSummaries: []assurancetypes.InvitationSummary{
					{
						InviteeAccountId: ptr.String(testAssuranceInviteeID1),
						Status:           assurancetypes.InvitationStatusPending,
					},
				},
			}, nil),
	)

	lister := &AssuranceInvitationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), assuranceTestOpts)
	a.Nil(err)
	a.Len(resources, 1)
	a.Equal(testAssuranceEnvARN2, *resources[0].(*AssuranceInvitation).EnvironmentARN)
}

func Test_Mock_AssuranceInvitation_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	lister := &AssuranceInvitationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), assuranceUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AssuranceInvitation_ListError(t *testing.T) {
	cases := []struct {
		name   string
		expect func(mockSvc *mock_assurance.MockAssuranceAPI)
	}{
		{
			name: "environments",
			expect: func(mockSvc *mock_assurance.MockAssuranceAPI) {
				mockSvc.EXPECT().
					ListEnvironments(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(nil, testAssuranceDenied)
			},
		},
		{
			name: "invitations",
			expect: func(mockSvc *mock_assurance.MockAssuranceAPI) {
				expectAssuranceEnvironments(mockSvc, testAssuranceEnv(testAssuranceEnvARN1, "env-1"))
				mockSvc.EXPECT().
					ListOutboundInvitations(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(nil, testAssuranceDenied)
			},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)
			c.expect(mockSvc)

			lister := &AssuranceInvitationLister{
				svc: mockSvc,
			}

			resources, err := lister.List(context.TODO(), assuranceTestOpts)
			a.ErrorIs(err, testAssuranceDenied)
			a.Nil(resources)
		})
	}
}

func Test_Mock_AssuranceInvitation_Filter(t *testing.T) {
	inactive := map[assurancetypes.InvitationStatus]bool{
		assurancetypes.InvitationStatusRevoked:  true,
		assurancetypes.InvitationStatusRejected: true,
		assurancetypes.InvitationStatusExpired:  true,
	}

	// A status a newer SDK might add must be deleted rather than skipped.
	statuses := append(assurancetypes.InvitationStatus("").Values(), "UNKNOWN", "")

	for _, status := range statuses {
		t.Run(string(status), func(t *testing.T) {
			invitation := &AssuranceInvitation{Status: status}

			if inactive[status] {
				assert.EqualError(t, invitation.Filter(), "invitation is "+string(status))
			} else {
				assert.NoError(t, invitation.Filter())
			}
		})
	}
}

func Test_Mock_AssuranceInvitation_Properties(t *testing.T) {
	a := assert.New(t)

	expires := time.Date(2026, 1, 9, 3, 4, 5, 0, time.UTC)
	invitation := &AssuranceInvitation{
		InviteeAccountID: ptr.String(testAssuranceInviteeID1),
		Status:           assurancetypes.InvitationStatusActive,
		ExpiresAt:        &expires,
		EnvironmentARN:   ptr.String(testAssuranceEnvARN1),
		EnvironmentName:  ptr.String("env-1"),
	}

	props := invitation.Properties()

	a.Equal(testAssuranceInviteeID1, props.Get("InviteeAccountID"))
	a.Equal("ACTIVE", props.Get("Status"))
	a.Equal(expires.Format(time.RFC3339), props.Get("ExpiresAt"))
	a.Equal(testAssuranceEnvARN1, props.Get("EnvironmentARN"))
	a.Equal("env-1", props.Get("EnvironmentName"))
	a.Equal(testAssuranceInviteeID1, invitation.String())

	a.Equal("", (&AssuranceInvitation{}).String())
}

func Test_Mock_AssuranceInvitation_Remove(t *testing.T) {
	cases := []struct {
		name      string
		deleteErr error
		wantErr   bool
	}{
		{name: "accepted"},
		{name: "already gone", deleteErr: testAssuranceNotFound},
		{name: "error", deleteErr: testAssuranceDenied, wantErr: true},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

			var out *assurance.DeleteInvitationOutput
			if c.deleteErr == nil {
				out = &assurance.DeleteInvitationOutput{}
			}

			mockSvc.EXPECT().
				DeleteInvitation(gomock.Any(), gomock.Eq(&assurance.DeleteInvitationInput{
					EnvironmentArn:   ptr.String(testAssuranceEnvARN1),
					InviteeAccountId: ptr.String(testAssuranceInviteeID1),
				})).
				Return(out, c.deleteErr)

			invitation := &AssuranceInvitation{
				svc:              mockSvc,
				InviteeAccountID: ptr.String(testAssuranceInviteeID1),
				EnvironmentARN:   ptr.String(testAssuranceEnvARN1),
			}

			err := invitation.Remove(context.TODO())
			if !c.wantErr {
				a.Nil(err)
				return
			}

			var hold liberrors.ErrHoldResource
			a.ErrorIs(err, c.deleteErr)
			a.False(errors.As(err, &hold))
		})
	}
}

// After a failed delete, HandleWait still looks the invitation up. If it is gone or no longer grants access, nil
// lets libnuke list it again and mark the item finished; otherwise the delete's error stays the item's reason.
func Test_Mock_AssuranceInvitation_RemoveErrorHandleWait(t *testing.T) {
	cases := []struct {
		name    string
		status  assurancetypes.InvitationStatus
		getErr  error
		wantNil bool
	}{
		{name: "active", status: assurancetypes.InvitationStatusActive},
		{name: "pending", status: assurancetypes.InvitationStatusPending},
		{name: "revoked", status: assurancetypes.InvitationStatusRevoked, wantNil: true},
		{name: "expired", status: assurancetypes.InvitationStatusExpired, wantNil: true},
		{name: "gone", getErr: testAssuranceNotFound, wantNil: true},
		{name: "lookup error", getErr: testAssuranceThrottle},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

			var out *assurance.GetInvitationOutput
			if c.getErr == nil {
				out = &assurance.GetInvitationOutput{
					InviteeAccountId: ptr.String(testAssuranceInviteeID1),
					Status:           c.status,
				}
			}

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteInvitation(gomock.Any(), gomock.Any()).
					Return(nil, testAssuranceDenied),
				mockSvc.EXPECT().
					GetInvitation(gomock.Any(), gomock.Any()).
					Return(out, c.getErr),
			)

			invitation := &AssuranceInvitation{
				svc:              mockSvc,
				InviteeAccountID: ptr.String(testAssuranceInviteeID1),
				EnvironmentARN:   ptr.String(testAssuranceEnvARN1),
			}

			a.ErrorIs(invitation.Remove(context.TODO()), testAssuranceDenied)

			err := invitation.HandleWait(context.TODO())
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

func Test_Mock_AssuranceInvitation_HandleWait(t *testing.T) {
	cases := []struct {
		name     string
		status   assurancetypes.InvitationStatus
		getErr   error
		wantNil  bool
		wantWait bool
	}{
		{name: "gone", getErr: testAssuranceNotFound, wantNil: true},
		{name: "revoked", status: assurancetypes.InvitationStatusRevoked, wantNil: true},
		{name: "rejected", status: assurancetypes.InvitationStatusRejected, wantNil: true},
		{name: "expired", status: assurancetypes.InvitationStatusExpired, wantNil: true},
		{name: "pending", status: assurancetypes.InvitationStatusPending, wantWait: true},
		{name: "active", status: assurancetypes.InvitationStatusActive, wantWait: true},
		{name: "unknown", status: "UNKNOWN", wantWait: true},
		{name: "lookup error", getErr: testAssuranceThrottle},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

			var out *assurance.GetInvitationOutput
			if c.getErr == nil {
				out = &assurance.GetInvitationOutput{
					InviteeAccountId: ptr.String(testAssuranceInviteeID1),
					Status:           c.status,
				}
			}

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteInvitation(gomock.Any(), gomock.Any()).
					Return(&assurance.DeleteInvitationOutput{}, nil),
				mockSvc.EXPECT().
					GetInvitation(gomock.Any(), gomock.Eq(&assurance.GetInvitationInput{
						EnvironmentArn:   ptr.String(testAssuranceEnvARN1),
						InviteeAccountId: ptr.String(testAssuranceInviteeID1),
					})).
					Return(out, c.getErr),
			)

			invitation := &AssuranceInvitation{
				svc:              mockSvc,
				InviteeAccountID: ptr.String(testAssuranceInviteeID1),
				EnvironmentARN:   ptr.String(testAssuranceEnvARN1),
			}

			a.NoError(invitation.Remove(context.TODO()))
			err := invitation.HandleWait(context.TODO())

			var wait liberrors.ErrWaitResource
			switch {
			case c.wantNil:
				a.Nil(err)
			case c.wantWait:
				a.True(errors.As(err, &wait))
				a.ErrorContains(err, "status is "+string(c.status))
			default:
				a.ErrorIs(err, c.getErr)
				a.False(errors.As(err, &wait))
			}
		})
	}
}

// An invitation that still grants access after assuranceMaxWaitPolls checks fails, so its delete is started again,
// at most assuranceMaxDeleteAttempts times. After that Remove and HandleWait return the same plain error while it
// grants access, and an invitation that is revoked by a later check still ends finished.
func Test_Mock_AssuranceInvitation_DeleteCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	invitation := &AssuranceInvitation{
		svc:              mockSvc,
		InviteeAccountID: ptr.String(testAssuranceInviteeID1),
		EnvironmentARN:   ptr.String(testAssuranceEnvARN1),
	}

	active := &assurance.GetInvitationOutput{
		InviteeAccountId: ptr.String(testAssuranceInviteeID1),
		Status:           assurancetypes.InvitationStatusActive,
	}

	var wait liberrors.ErrWaitResource

	for range assuranceMaxDeleteAttempts {
		mockSvc.EXPECT().
			DeleteInvitation(gomock.Any(), gomock.Any()).
			Return(&assurance.DeleteInvitationOutput{}, nil)
		mockSvc.EXPECT().
			GetInvitation(gomock.Any(), gomock.Any()).
			Return(active, nil).
			Times(assuranceMaxWaitPolls + 1)

		a.NoError(invitation.Remove(context.TODO()))

		for range assuranceMaxWaitPolls {
			a.True(errors.As(invitation.HandleWait(context.TODO()), &wait))
		}

		err := invitation.HandleWait(context.TODO())
		a.ErrorContains(err, fmt.Sprintf("invitation still exists %d checks", assuranceMaxWaitPolls))
		a.False(errors.As(err, &wait))
	}

	// No further delete: DeleteInvitation has no expectation left.
	gomock.InOrder(
		mockSvc.EXPECT().
			GetInvitation(gomock.Any(), gomock.Any()).
			Return(active, nil),
		mockSvc.EXPECT().
			GetInvitation(gomock.Any(), gomock.Any()).
			Return(&assurance.GetInvitationOutput{
				InviteeAccountId: ptr.String(testAssuranceInviteeID1),
				Status:           assurancetypes.InvitationStatusRevoked,
			}, nil),
	)

	capMsg := fmt.Sprintf("invitation deletion did not complete after %d attempts", assuranceMaxDeleteAttempts)

	capErr := invitation.Remove(context.TODO())
	a.EqualError(capErr, capMsg)

	err := invitation.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.False(errors.As(err, &wait))

	// Once the invitation is revoked, HandleWait returns nil so libnuke lists it again and its filter marks the item
	// finished.
	a.EqualError(invitation.Remove(context.TODO()), capMsg)
	a.Nil(invitation.HandleWait(context.TODO()))
}
