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

	"github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol"
	agentregistrytypes "github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_agentregistrycontrol"
	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const (
	testARPublisherARN1      = "arn:aws:agent-registry::012345678901:publisher/pub-1"
	testARPublisherARN2      = "arn:aws:agent-registry::012345678901:publisher/pub-2"
	testARSharedPublisherARN = "arn:aws:agent-registry::999999999999:publisher/pub-shared"
)

func Test_Mock_AgentRegistryPublisher_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListPublishers(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListPublishersInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListPublishersOutput{
				Items: []agentregistrytypes.PublisherSummary{
					{
						PublisherArn:     ptr.String(testARPublisherARN1),
						Value:            &agentregistrytypes.IdentifierMemberDomain{Value: "example.com"},
						IdentifierType:   agentregistrytypes.IdentifierTypeDomain,
						Status:           agentregistrytypes.VerificationStatusActive,
						AssociationCount: ptr.Int32(2),
						CreatedAt:        &created,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			GetPublisher(gomock.Any(), gomock.Eq(&agentregistrycontrol.GetPublisherInput{
				PublisherArn: ptr.String(testARPublisherARN1),
			})).
			Return(&agentregistrycontrol.GetPublisherOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListPublishers(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListPublishersInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListPublishersOutput{
				Items: []agentregistrytypes.PublisherSummary{
					{
						PublisherArn: ptr.String(testARPublisherARN2),
						Value:        &agentregistrytypes.IdentifierMemberDomain{Value: "example.org"},
						// A publisher that is already being deleted is still tracked until it is gone.
						Status: agentregistrytypes.VerificationStatusDeleting,
					},
					// Shared by another account: no tag lookup, and filtered out.
					{
						PublisherArn: ptr.String(testARSharedPublisherARN),
						Value:        &agentregistrytypes.IdentifierMemberDomain{Value: "example.net"},
						Status:       agentregistrytypes.VerificationStatusActive,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			GetPublisher(gomock.Any(), gomock.Eq(&agentregistrycontrol.GetPublisherInput{
				PublisherArn: ptr.String(testARPublisherARN2),
			})).
			Return(nil, testAgentRegistryAccessDenied("GetPublisher")),
	)

	lister := &AgentRegistryPublisherLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), agentRegistryHomeOpts)
	a.Nil(err)
	a.Len(resources, 3)

	first := resources[0].(*AgentRegistryPublisher)
	a.Equal(testARPublisherARN1, *first.ARN)
	a.Equal("example.com", *first.Domain)
	a.Equal(agentregistrytypes.IdentifierTypeDomain, first.IdentifierType)
	a.Equal(agentregistrytypes.VerificationStatusActive, first.Status)
	a.Equal(int32(2), *first.AssociationCount)
	a.Equal("012345678901", *first.OwnerAccountID)
	a.Equal(created, *first.CreatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)
	a.NoError(first.Filter())

	second := resources[1].(*AgentRegistryPublisher)
	a.Equal("example.org", *second.Domain)
	a.Equal(agentregistrytypes.VerificationStatusDeleting, second.Status)
	a.Nil(second.Tags)
	a.NoError(second.Filter(), "a deleting publisher must not be filtered")

	shared := resources[2].(*AgentRegistryPublisher)
	a.Equal("999999999999", *shared.OwnerAccountID)
	a.Nil(shared.Tags)
	a.EqualError(shared.Filter(), "publisher is owned by another account")
}

// Publishers aren't regional, so they are listed in the home region of the partition only.
func Test_Mock_AgentRegistryPublisher_ListOtherRegions(t *testing.T) {
	cases := map[string]*nuke.ListerOpts{
		"not home region": testListerOpts,
		"unsupported":     agentRegistryUnsupportedOpts,
	}

	for name, opts := range cases {
		t.Run(name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			// No expectations: any API call fails the test.
			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			lister := &AgentRegistryPublisherLister{
				svc: mockSvc,
			}

			resources, err := lister.List(context.TODO(), opts)
			a.Nil(err)
			a.Empty(resources)
		})
	}
}

func Test_Mock_AgentRegistryPublisher_ListGovCloud(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)
	mockSvc.EXPECT().
		ListPublishers(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&agentregistrycontrol.ListPublishersOutput{}, nil)

	lister := &AgentRegistryPublisherLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), &nuke.ListerOpts{
		Region:    &nuke.Region{Name: "us-gov-west-1"},
		AccountID: testListerOpts.AccountID,
		Logger:    testListerOpts.Logger,
	})
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AgentRegistryPublisher_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	listErr := testAgentRegistryAccessDenied("ListPublishers")
	mockSvc.EXPECT().
		ListPublishers(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AgentRegistryPublisherLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), agentRegistryHomeOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)
}

func Test_Mock_AgentRegistryPublisher_Filter(t *testing.T) {
	cases := []struct {
		name      string
		owner     *string
		accountID string
		wantErr   bool
	}{
		{name: "owned", owner: ptr.String("012345678901"), accountID: "012345678901"},
		{name: "shared", owner: ptr.String("999999999999"), accountID: "012345678901", wantErr: true},
		// When either account is unknown, the publisher is kept rather than skipped silently.
		{name: "owner unknown", accountID: "012345678901"},
		{name: "account unknown", owner: ptr.String("999999999999")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			publisher := &AgentRegistryPublisher{
				ARN:            ptr.String(testARPublisherARN1),
				OwnerAccountID: c.owner,
				accountID:      c.accountID,
			}

			if c.wantErr {
				assert.Error(t, publisher.Filter())
			} else {
				assert.NoError(t, publisher.Filter())
			}
		})
	}
}

func Test_Mock_AgentRegistryPublisher_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	publisher := &AgentRegistryPublisher{
		ARN:              ptr.String(testARPublisherARN1),
		Domain:           ptr.String("example.com"),
		IdentifierType:   agentregistrytypes.IdentifierTypeDomain,
		Status:           agentregistrytypes.VerificationStatusActionRequired,
		AssociationCount: ptr.Int32(0),
		OwnerAccountID:   ptr.String("012345678901"),
		CreatedAt:        &created,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := publisher.Properties()

	a.Equal(testARPublisherARN1, props.Get("ARN"))
	a.Equal("example.com", props.Get("Domain"))
	a.Equal("DOMAIN", props.Get("IdentifierType"))
	a.Equal("ACTION_REQUIRED", props.Get("Status"))
	a.Equal("0", props.Get("AssociationCount"))
	a.Equal("012345678901", props.Get("OwnerAccountID"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal(testARPublisherARN1, publisher.String())

	a.Equal("", (&AgentRegistryPublisher{}).String())

	a.Nil(agentRegistryPublisherDomain(nil))
	a.Nil(agentRegistryPublisherDomain(&agentregistrytypes.UnknownUnionMember{Tag: "other"}))
}

func Test_Mock_AgentRegistryPublisher_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	mockSvc.EXPECT().
		DeletePublisher(gomock.Any(), gomock.Eq(&agentregistrycontrol.DeletePublisherInput{
			PublisherArn: ptr.String(testARPublisherARN1),
		})).
		Return(&agentregistrycontrol.DeletePublisherOutput{}, nil)

	publisher := &AgentRegistryPublisher{
		svc: mockSvc,
		ARN: ptr.String(testARPublisherARN1),
	}

	a.Nil(publisher.Remove(context.TODO()))
	a.Equal(1, publisher.attempts)
}

func Test_Mock_AgentRegistryPublisher_RemoveErrors(t *testing.T) {
	accessDenied := testAgentRegistryAccessDenied("DeletePublisher")

	cases := []struct {
		name      string
		deleteErr error
		wantErr   error
	}{
		{name: "already gone", deleteErr: testAgentRegistryNotFound("DeletePublisher")},
		// An error that isn't about the publisher's state is returned without looking it up.
		{name: "access denied", deleteErr: accessDenied, wantErr: accessDenied},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)
			mockSvc.EXPECT().
				DeletePublisher(gomock.Any(), gomock.Any()).
				Return(nil, c.deleteErr)

			publisher := &AgentRegistryPublisher{
				svc: mockSvc,
				ARN: ptr.String(testARPublisherARN1),
			}

			err := publisher.Remove(context.TODO())
			if c.wantErr == nil {
				a.Nil(err)
			} else {
				a.ErrorIs(err, c.wantErr)
			}
			a.Equal(0, publisher.attempts)
		})
	}
}

func Test_Mock_AgentRegistryPublisher_RemoveRejected(t *testing.T) {
	getErr := testAgentRegistryErr("GetPublisher", &agentregistrytypes.ThrottlingException{Message: ptr.String("slow down")})

	cases := []struct {
		name         string
		status       agentregistrytypes.VerificationStatus
		getErr       error
		wantNil      bool
		wantAttempts int
	}{
		{name: "gone", getErr: testAgentRegistryNotFound("GetPublisher"), wantNil: true},
		{name: "get error", getErr: getErr},
		{name: "deleting", status: agentregistrytypes.VerificationStatusDeleting, wantNil: true, wantAttempts: 1},
		// Records are still associated: a plain error, never a hold.
		{name: "active", status: agentregistrytypes.VerificationStatusActive},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			deleteErr := testAgentRegistryConflict("DeletePublisher")
			var getOut *agentregistrycontrol.GetPublisherOutput
			if c.getErr == nil {
				getOut = &agentregistrycontrol.GetPublisherOutput{Status: c.status}
			}

			gomock.InOrder(
				mockSvc.EXPECT().
					DeletePublisher(gomock.Any(), gomock.Any()).
					Return(nil, deleteErr),
				mockSvc.EXPECT().
					GetPublisher(gomock.Any(), gomock.Eq(&agentregistrycontrol.GetPublisherInput{
						PublisherArn: ptr.String(testARPublisherARN1),
					})).
					Return(getOut, c.getErr),
			)

			publisher := &AgentRegistryPublisher{
				svc: mockSvc,
				ARN: ptr.String(testARPublisherARN1),
			}

			err := publisher.Remove(context.TODO())
			a.Equal(c.wantAttempts, publisher.attempts)

			if c.wantNil {
				a.Nil(err)
				return
			}

			a.ErrorIs(err, deleteErr)

			var hold liberrors.ErrHoldResource
			a.False(errors.As(err, &hold))
		})
	}
}

func Test_Mock_AgentRegistryPublisher_HandleWait(t *testing.T) {
	getErr := testAgentRegistryErr("GetPublisher", &agentregistrytypes.ThrottlingException{Message: ptr.String("slow down")})

	cases := []struct {
		name     string
		status   agentregistrytypes.VerificationStatus
		getErr   error
		wantNil  bool
		wantWait bool
		wantMsg  string
	}{
		{name: "gone", getErr: testAgentRegistryNotFound("GetPublisher"), wantNil: true},
		{name: "get error", getErr: getErr, wantMsg: "slow down"},
		{name: "deleting", status: agentregistrytypes.VerificationStatusDeleting, wantWait: true},
		{name: "active", status: agentregistrytypes.VerificationStatusActive, wantMsg: "publisher is not being deleted, status is ACTIVE"},
		{name: "failed", status: agentregistrytypes.VerificationStatusFailed, wantMsg: "status is FAILED"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			var getOut *agentregistrycontrol.GetPublisherOutput
			if c.getErr == nil {
				getOut = &agentregistrycontrol.GetPublisherOutput{Status: c.status}
			}
			mockSvc.EXPECT().
				GetPublisher(gomock.Any(), gomock.Any()).
				Return(getOut, c.getErr)

			publisher := &AgentRegistryPublisher{
				svc: mockSvc,
				ARN: ptr.String(testARPublisherARN1),
			}

			err := publisher.HandleWait(context.TODO())

			var wait liberrors.ErrWaitResource
			switch {
			case c.wantNil:
				a.Nil(err)
			case c.wantWait:
				a.True(errors.As(err, &wait))
			default:
				a.False(errors.As(err, &wait))
				a.ErrorContains(err, c.wantMsg)
			}
		})
	}
}

// A Failed item gets Remove and then HandleWait in one libnuke pass, and HandleWait's error replaces the item's
// reason, so the delete's own error has to come through.
func Test_Mock_AgentRegistryPublisher_HandleWaitReportsRemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	deleteErr := testAgentRegistryConflict("DeletePublisher")
	gomock.InOrder(
		mockSvc.EXPECT().
			DeletePublisher(gomock.Any(), gomock.Any()).
			Return(nil, deleteErr),
		mockSvc.EXPECT().
			GetPublisher(gomock.Any(), gomock.Any()).
			Return(&agentregistrycontrol.GetPublisherOutput{Status: agentregistrytypes.VerificationStatusActive}, nil).
			Times(2),
	)

	publisher := &AgentRegistryPublisher{
		svc: mockSvc,
		ARN: ptr.String(testARPublisherARN1),
	}

	a.ErrorIs(publisher.Remove(context.TODO()), deleteErr)

	err := publisher.HandleWait(context.TODO())
	a.ErrorIs(err, deleteErr)
	a.ErrorContains(err, "status is ACTIVE")
}

func Test_Mock_AgentRegistryPublisher_HandleWaitCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	mockSvc.EXPECT().
		GetPublisher(gomock.Any(), gomock.Any()).
		Return(&agentregistrycontrol.GetPublisherOutput{Status: agentregistrytypes.VerificationStatusDeleting}, nil).
		Times(agentRegistryMaxChecks + 1)

	publisher := &AgentRegistryPublisher{
		svc: mockSvc,
		ARN: ptr.String(testARPublisherARN1),
	}
	publisher.accepted()

	var wait liberrors.ErrWaitResource
	for range agentRegistryMaxChecks {
		a.True(errors.As(publisher.HandleWait(context.TODO()), &wait))
	}

	err := publisher.HandleWait(context.TODO())
	a.False(errors.As(err, &wait))
	a.ErrorContains(err, fmt.Sprintf("publisher deletion did not finish after %d checks", agentRegistryMaxChecks))
}

func Test_Mock_AgentRegistryPublisher_RemoveAttemptsCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	active := &agentregistrycontrol.GetPublisherOutput{Status: agentregistrytypes.VerificationStatusActive}

	publisher := &AgentRegistryPublisher{
		svc: mockSvc,
		ARN: ptr.String(testARPublisherARN1),
	}

	var wait liberrors.ErrWaitResource
	for range agentRegistryMaxAttempts {
		gomock.InOrder(
			mockSvc.EXPECT().
				DeletePublisher(gomock.Any(), gomock.Any()).
				Return(&agentregistrycontrol.DeletePublisherOutput{}, nil),
			mockSvc.EXPECT().
				GetPublisher(gomock.Any(), gomock.Any()).
				Return(active, nil),
		)

		a.NoError(publisher.Remove(context.TODO()))

		err := publisher.HandleWait(context.TODO())
		a.Error(err)
		a.False(errors.As(err, &wait))
	}

	// No further delete is started: DeletePublisher has no expectation left.
	mockSvc.EXPECT().
		GetPublisher(gomock.Any(), gomock.Any()).
		Return(active, nil)

	capErr := publisher.Remove(context.TODO())
	a.EqualError(capErr, fmt.Sprintf("publisher deletion did not complete after %d attempts", agentRegistryMaxAttempts))

	err := publisher.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.False(errors.As(err, &wait))
}
