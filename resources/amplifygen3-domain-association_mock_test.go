package resources

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"
	amplifygen3types "github.com/aws/aws-sdk-go-v2/service/amplifygen3/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_amplifygen3"
)

const (
	testAG3DomainARN1 = "arn:aws:amplifygen3:us-east-2:012345678901:app/app-1/domain/www.example.com"
	testAG3DomainARN2 = "arn:aws:amplifygen3:us-east-2:012345678901:app/app-2/domain/example.org"
)

func testAG3Domain(svc AmplifyGen3API) *AmplifyGen3DomainAssociation {
	return &AmplifyGen3DomainAssociation{
		svc:        svc,
		AppName:    ptr.String("app-1"),
		DomainName: ptr.String("www.example.com"),
	}
}

func testAG3DomainStatus(status amplifygen3types.DomainAssociationStatus) *amplifygen3.GetDomainAssociationOutput {
	return &amplifygen3.GetDomainAssociationOutput{
		AppName:      ptr.String("app-1"),
		DomainName:   ptr.String("www.example.com"),
		DomainStatus: status,
	}
}

func Test_Mock_AmplifyGen3DomainAssociation_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListDomainAssociationsForAccount(gomock.Any(), gomock.Eq(&amplifygen3.ListDomainAssociationsForAccountInput{
				MaxResults: ptr.Int32(50),
			}), gomock.Any()).
			Return(&amplifygen3.ListDomainAssociationsForAccountOutput{
				DomainAssociations: []amplifygen3types.DomainAssociationAccountSummary{
					{
						AppName:      ptr.String("app-1"),
						DomainName:   ptr.String("www.example.com"),
						DomainStatus: amplifygen3types.DomainAssociationStatusActive,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			GetDomainAssociation(gomock.Any(), gomock.Eq(&amplifygen3.GetDomainAssociationInput{
				AppName:    ptr.String("app-1"),
				DomainName: ptr.String("www.example.com"),
			})).
			Return(&amplifygen3.GetDomainAssociationOutput{
				DomainAssociationArn: ptr.String(testAG3DomainARN1),
				AppName:              ptr.String("app-1"),
				DomainName:           ptr.String("www.example.com"),
				DnsManagementType:    amplifygen3types.DnsManagementTypeRoute53,
				DomainStatus:         amplifygen3types.DomainAssociationStatusActive,
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&amplifygen3.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAG3DomainARN1),
			})).
			Return(&amplifygen3.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListDomainAssociationsForAccount(gomock.Any(), gomock.Eq(&amplifygen3.ListDomainAssociationsForAccountInput{
				MaxResults: ptr.Int32(50),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&amplifygen3.ListDomainAssociationsForAccountOutput{
				DomainAssociations: []amplifygen3types.DomainAssociationAccountSummary{
					{
						AppName:      ptr.String("app-2"),
						DomainName:   ptr.String("example.org"),
						DomainStatus: amplifygen3types.DomainAssociationStatusPendingDnsValidation,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			GetDomainAssociation(gomock.Any(), gomock.Eq(&amplifygen3.GetDomainAssociationInput{
				AppName:    ptr.String("app-2"),
				DomainName: ptr.String("example.org"),
			})).
			Return(&amplifygen3.GetDomainAssociationOutput{
				DomainAssociationArn: ptr.String(testAG3DomainARN2),
				DnsManagementType:    amplifygen3types.DnsManagementTypeNsDelegation,
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&amplifygen3.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAG3DomainARN2),
			})).
			Return(&amplifygen3.ListTagsForResourceOutput{}, nil),
	)

	lister := &AmplifyGen3DomainAssociationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*AmplifyGen3DomainAssociation)
	a.Equal("app-1", *first.AppName)
	a.Equal("www.example.com", *first.DomainName)
	a.Equal(testAG3DomainARN1, *first.ARN)
	a.Equal(amplifygen3types.DomainAssociationStatusActive, first.Status)
	a.Equal(amplifygen3types.DnsManagementTypeRoute53, first.DNSManagementType)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	second := resources[1].(*AmplifyGen3DomainAssociation)
	a.Equal("app-2", *second.AppName)
	a.Equal("example.org", *second.DomainName)
	a.Equal(testAG3DomainARN2, *second.ARN)
	a.Equal(amplifygen3types.DomainAssociationStatusPendingDnsValidation, second.Status)
	a.Equal(amplifygen3types.DnsManagementTypeNsDelegation, second.DNSManagementType)
	a.Empty(second.Tags)
}

func Test_Mock_AmplifyGen3DomainAssociation_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	lister := &AmplifyGen3DomainAssociationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), amplifyGen3UnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

// The ARN, DNS management type and tags only feed filters, so a failed lookup keeps the domain without them.
func Test_Mock_AmplifyGen3DomainAssociation_ListDescribeError(t *testing.T) {
	cases := []struct {
		name    string
		getErr  error
		tagsErr error
	}{
		{name: "get", getErr: testAG3AccessDenied("GetDomainAssociation")},
		{name: "get not found", getErr: testAG3NotFound("GetDomainAssociation")},
		{name: "tags", tagsErr: testAG3AccessDenied("ListTagsForResource")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			mockSvc.EXPECT().
				ListDomainAssociationsForAccount(gomock.Any(), gomock.Any(), gomock.Any()).
				Return(&amplifygen3.ListDomainAssociationsForAccountOutput{
					DomainAssociations: []amplifygen3types.DomainAssociationAccountSummary{
						{AppName: ptr.String("app-1"), DomainName: ptr.String("www.example.com")},
					},
				}, nil)

			if c.getErr != nil {
				mockSvc.EXPECT().
					GetDomainAssociation(gomock.Any(), gomock.Any()).
					Return(nil, c.getErr)
			} else {
				mockSvc.EXPECT().
					GetDomainAssociation(gomock.Any(), gomock.Any()).
					Return(&amplifygen3.GetDomainAssociationOutput{
						DomainAssociationArn: ptr.String(testAG3DomainARN1),
					}, nil)
				mockSvc.EXPECT().
					ListTagsForResource(gomock.Any(), gomock.Any()).
					Return(nil, c.tagsErr)
			}

			lister := &AmplifyGen3DomainAssociationLister{
				svc: mockSvc,
			}

			resources, err := lister.List(context.TODO(), testListerOpts)
			a.Nil(err)
			a.Len(resources, 1)

			domain := resources[0].(*AmplifyGen3DomainAssociation)
			a.Equal("www.example.com", *domain.DomainName)
			a.Nil(domain.Tags)
			if c.getErr != nil {
				a.Nil(domain.ARN)
			} else {
				a.Equal(testAG3DomainARN1, *domain.ARN)
			}
		})
	}
}

func Test_Mock_AmplifyGen3DomainAssociation_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	listErr := testAG3AccessDenied("ListDomainAssociationsForAccount")
	mockSvc.EXPECT().
		ListDomainAssociationsForAccount(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AmplifyGen3DomainAssociationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_AmplifyGen3DomainAssociation_Properties(t *testing.T) {
	a := assert.New(t)

	domain := &AmplifyGen3DomainAssociation{
		AppName:           ptr.String("app-1"),
		DomainName:        ptr.String("www.example.com"),
		ARN:               ptr.String(testAG3DomainARN1),
		Status:            amplifygen3types.DomainAssociationStatusActive,
		DNSManagementType: amplifygen3types.DnsManagementTypeManual,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := domain.Properties()

	a.Equal("app-1", props.Get("AppName"))
	a.Equal("www.example.com", props.Get("DomainName"))
	a.Equal(testAG3DomainARN1, props.Get("ARN"))
	a.Equal("ACTIVE", props.Get("Status"))
	a.Equal("MANUAL", props.Get("DNSManagementType"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("app-1 -> www.example.com", domain.String())
	a.Equal(" -> ", (&AmplifyGen3DomainAssociation{}).String())
}

func Test_Mock_AmplifyGen3DomainAssociation_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteDomainAssociation(gomock.Any(), gomock.Eq(&amplifygen3.DeleteDomainAssociationInput{
			AppName:    ptr.String("app-1"),
			DomainName: ptr.String("www.example.com"),
		})).
		Return(&amplifygen3.DeleteDomainAssociationOutput{
			DomainStatus: amplifygen3types.DomainAssociationStatusDeleting,
		}, nil)

	domain := testAG3Domain(mockSvc)
	domain.waitChecks = 5

	a.Nil(domain.Remove(context.TODO()))
	a.Equal(1, domain.deleteAttempts)
	a.Equal(0, domain.waitChecks)
}

func Test_Mock_AmplifyGen3DomainAssociation_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteDomainAssociation(gomock.Any(), gomock.Any()).
		Return(nil, testAG3NotFound("DeleteDomainAssociation"))

	domain := testAG3Domain(mockSvc)

	a.Nil(domain.Remove(context.TODO()))
	a.Equal(0, domain.deleteAttempts)
}

func Test_Mock_AmplifyGen3DomainAssociation_RemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	// Only a conflict looks up the status; any other error is returned without further calls.
	deleteErr := testAG3Throttled("DeleteDomainAssociation")
	mockSvc.EXPECT().
		DeleteDomainAssociation(gomock.Any(), gomock.Any()).
		Return(nil, deleteErr)

	domain := testAG3Domain(mockSvc)

	err := domain.Remove(context.TODO())
	a.ErrorIs(err, deleteErr)
	a.Equal(0, domain.deleteAttempts)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
}

func Test_Mock_AmplifyGen3DomainAssociation_RemoveConflictLookup(t *testing.T) {
	cases := []struct {
		name    string
		getErr  error
		wantNil bool
	}{
		{name: "gone", getErr: testAG3NotFound("GetDomainAssociation"), wantNil: true},
		{name: "get error", getErr: testAG3Throttled("GetDomainAssociation")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			conflict := testAG3Conflict("DeleteDomainAssociation")
			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteDomainAssociation(gomock.Any(), gomock.Any()).
					Return(nil, conflict),
				mockSvc.EXPECT().
					GetDomainAssociation(gomock.Any(), gomock.Eq(&amplifygen3.GetDomainAssociationInput{
						AppName:    ptr.String("app-1"),
						DomainName: ptr.String("www.example.com"),
					})).
					Return(nil, c.getErr),
			)

			domain := testAG3Domain(mockSvc)

			err := domain.Remove(context.TODO())
			if c.wantNil {
				a.Nil(err)
				return
			}

			// The delete's own error is reported, not the failed lookup.
			var hold liberrors.ErrHoldResource
			a.ErrorIs(err, conflict)
			a.False(errors.As(err, &hold))
		})
	}
}

// Test_Mock_AmplifyGen3DomainAssociation_RemoveConflictStatusMatrix pins, for every status, what Remove does
// after a conflict. Only the domain's own transitions hold. The PENDING_* validations can last up to 72 hours,
// so they must fail instead, to be retried, rather than hold the run.
func Test_Mock_AmplifyGen3DomainAssociation_RemoveConflictStatusMatrix(t *testing.T) {
	holds := map[amplifygen3types.DomainAssociationStatus]bool{
		amplifygen3types.DomainAssociationStatusCreating:     true,
		amplifygen3types.DomainAssociationStatusProvisioning: true,
		amplifygen3types.DomainAssociationStatusUpdating:     true,
	}

	// A status a newer SDK might add must fall back to a plain error, so the delete is retried.
	statuses := append(amplifygen3types.DomainAssociationStatus("").Values(), "UNKNOWN")

	for _, status := range statuses {
		t.Run(string(status), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			conflict := testAG3Conflict("DeleteDomainAssociation")
			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteDomainAssociation(gomock.Any(), gomock.Any()).
					Return(nil, conflict),
				mockSvc.EXPECT().
					GetDomainAssociation(gomock.Any(), gomock.Any()).
					Return(testAG3DomainStatus(status), nil),
			)

			domain := testAG3Domain(mockSvc)
			err := domain.Remove(context.TODO())

			var hold liberrors.ErrHoldResource
			switch {
			case status == amplifygen3types.DomainAssociationStatusDeleting:
				// A delete already in progress counts as an attempt, so its wait is capped too.
				a.Nil(err)
				a.Equal(1, domain.deleteAttempts)
			case holds[status]:
				a.True(errors.As(err, &hold))
				a.ErrorContains(err, string(status))
				a.Equal(0, domain.deleteAttempts)
			default:
				a.ErrorIs(err, conflict)
				a.False(errors.As(err, &hold))
				a.Equal(0, domain.deleteAttempts)
			}
		})
	}
}

func Test_Mock_AmplifyGen3DomainAssociation_HandleWait(t *testing.T) {
	getErr := testAG3Throttled("GetDomainAssociation")

	cases := []struct {
		name    string
		getErr  error
		wantNil bool
	}{
		{name: "gone", getErr: testAG3NotFound("GetDomainAssociation"), wantNil: true},
		{name: "get error", getErr: getErr},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			mockSvc.EXPECT().
				GetDomainAssociation(gomock.Any(), gomock.Any()).
				Return(nil, c.getErr)

			err := testAG3Domain(mockSvc).HandleWait(context.TODO())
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

// Test_Mock_AmplifyGen3DomainAssociation_HandleWaitStatusMatrix pins, for every status after an accepted
// delete, whether HandleWait waits. Only DELETING waits; any settled status fails so the delete is retried.
func Test_Mock_AmplifyGen3DomainAssociation_HandleWaitStatusMatrix(t *testing.T) {
	statuses := append(amplifygen3types.DomainAssociationStatus("").Values(), "UNKNOWN")

	for _, status := range statuses {
		t.Run(string(status), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

			describe := testAG3DomainStatus(status)
			describe.StatusReasonCode = amplifygen3types.DomainStatusReasonCodeCloudfrontCleanupFailed
			describe.StatusMessage = ptr.String("cleanup failed")

			mockSvc.EXPECT().
				GetDomainAssociation(gomock.Any(), gomock.Any()).
				Return(describe, nil)

			domain := testAG3Domain(mockSvc)
			domain.deleteAttempts = 1

			err := domain.HandleWait(context.TODO())

			var wait liberrors.ErrWaitResource
			switch status {
			case amplifygen3types.DomainAssociationStatusDeleting:
				a.True(errors.As(err, &wait))
				a.Equal(1, domain.waitChecks)
			case amplifygen3types.DomainAssociationStatusDeleteFailed:
				a.False(errors.As(err, &wait))
				a.ErrorContains(err, "deletion failed (CLOUDFRONT_CLEANUP_FAILED: cleanup failed)")
				a.ErrorContains(err, "status is DELETE_FAILED")
			default:
				a.False(errors.As(err, &wait))
				a.ErrorContains(err, "domain association is not being deleted, status is "+string(status))
			}
		})
	}
}

func Test_Mock_AmplifyGen3DomainAssociation_HandleWaitChecksCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	mockSvc.EXPECT().
		DeleteDomainAssociation(gomock.Any(), gomock.Any()).
		Return(&amplifygen3.DeleteDomainAssociationOutput{}, nil)
	mockSvc.EXPECT().
		GetDomainAssociation(gomock.Any(), gomock.Any()).
		Return(testAG3DomainStatus(amplifygen3types.DomainAssociationStatusDeleting), nil).
		Times(amplifyGen3MaxWaitChecks + 1)

	domain := testAG3Domain(mockSvc)
	a.NoError(domain.Remove(context.TODO()))

	var wait liberrors.ErrWaitResource
	for range amplifyGen3MaxWaitChecks {
		a.True(errors.As(domain.HandleWait(context.TODO()), &wait))
	}

	err := domain.HandleWait(context.TODO())
	a.False(errors.As(err, &wait))
	a.ErrorContains(err, fmt.Sprintf("status is DELETING after %d checks", amplifyGen3MaxWaitChecks))
}

func Test_Mock_AmplifyGen3DomainAssociation_HandleWaitReportsRemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	conflict := testAG3Conflict("DeleteDomainAssociation")
	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteDomainAssociation(gomock.Any(), gomock.Any()).
			Return(nil, conflict),
		mockSvc.EXPECT().
			GetDomainAssociation(gomock.Any(), gomock.Any()).
			Return(testAG3DomainStatus(amplifygen3types.DomainAssociationStatusPendingNsDelegation), nil).
			Times(2),
	)

	domain := testAG3Domain(mockSvc)

	a.ErrorIs(domain.Remove(context.TODO()), conflict)

	err := domain.HandleWait(context.TODO())
	a.ErrorIs(err, conflict)
	a.ErrorContains(err, "status is PENDING_NS_DELEGATION")

	var wait liberrors.ErrWaitResource
	a.False(errors.As(err, &wait))
}

// A delete that keeps ending in DELETE_FAILED is started at most amplifyGen3MaxDeleteAttempts times, after
// which Remove and HandleWait return the same error, so the item stays failed and the run ends.
func Test_Mock_AmplifyGen3DomainAssociation_RemoveAttemptsCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	domain := testAG3Domain(mockSvc)
	deleteFailed := testAG3DomainStatus(amplifygen3types.DomainAssociationStatusDeleteFailed)

	var hold liberrors.ErrHoldResource
	var wait liberrors.ErrWaitResource

	// Each round is a Failed item in one libnuke pass: Remove, then HandleWait.
	for range amplifyGen3MaxDeleteAttempts {
		gomock.InOrder(
			mockSvc.EXPECT().
				DeleteDomainAssociation(gomock.Any(), gomock.Any()).
				Return(&amplifygen3.DeleteDomainAssociationOutput{}, nil),
			mockSvc.EXPECT().
				GetDomainAssociation(gomock.Any(), gomock.Any()).
				Return(deleteFailed, nil),
		)

		a.NoError(domain.Remove(context.TODO()))

		err := domain.HandleWait(context.TODO())
		a.Error(err)
		a.False(errors.As(err, &wait))
	}

	// No further delete is started: DeleteDomainAssociation has no expectation left.
	mockSvc.EXPECT().
		GetDomainAssociation(gomock.Any(), gomock.Any()).
		Return(deleteFailed, nil)

	capMsg := fmt.Sprintf("did not complete after %d attempts", amplifyGen3MaxDeleteAttempts)

	capErr := domain.Remove(context.TODO())
	a.ErrorContains(capErr, capMsg)
	a.False(errors.As(capErr, &hold))

	err := domain.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.ErrorContains(err, "DELETE_FAILED")
	a.False(errors.As(err, &wait))
}
