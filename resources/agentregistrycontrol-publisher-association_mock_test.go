package resources

import (
	"context"
	"fmt"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol"
	agentregistrytypes "github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol/types"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_agentregistrycontrol"
)

const (
	testAROtherRegionRecordARN  = "arn:aws:agent-registry:us-west-2:012345678901:registry/reg-9/record/rec-9"
	testAROtherAccountRecordARN = "arn:aws:agent-registry:us-east-2:999999999999:registry/reg-8/record/rec-8"
)

func Test_Mock_AgentRegistryPublisherAssociation_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListPublisherAssociations(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListPublisherAssociationsInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListPublisherAssociationsOutput{
				Items: []agentregistrytypes.PublisherAssociation{
					{
						RecordArn:        ptr.String(testARRecordARN1),
						Publisher:        ptr.String(testARPublisherARN1),
						PublicIdentifier: ptr.String("urn:air:example.com:tool-1:mcp"),
						Status:           agentregistrytypes.AssociationStatusApproved,
					},
					// A record in another region is listed, and removed, in its own region.
					{
						RecordArn:        ptr.String(testAROtherRegionRecordARN),
						Publisher:        ptr.String(testARPublisherARN1),
						PublicIdentifier: ptr.String("urn:air:example.com:tool-9:mcp"),
						Status:           agentregistrytypes.AssociationStatusApproved,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListPublisherAssociations(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListPublisherAssociationsInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListPublisherAssociationsOutput{
				Items: []agentregistrytypes.PublisherAssociation{
					{
						RecordArn:        ptr.String(testARRecordARN2),
						Publisher:        ptr.String(testARPublisherARN2),
						PublicIdentifier: ptr.String("urn:air:example.org:agent-2:agent"),
						Status:           agentregistrytypes.AssociationStatusPendingApproval,
					},
					// Created by another account: kept so it shows up, and filtered.
					{
						RecordArn:        ptr.String(testAROtherAccountRecordARN),
						Publisher:        ptr.String(testARPublisherARN1),
						PublicIdentifier: ptr.String("urn:air:example.com:tool-8:mcp"),
						Status:           agentregistrytypes.AssociationStatusApproved,
					},
				},
			}, nil),
	)

	lister := &AgentRegistryPublisherAssociationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 3)

	first := resources[0].(*AgentRegistryPublisherAssociation)
	a.Equal(testARRecordARN1, *first.RecordARN)
	a.Equal(testARPublisherARN1, *first.PublisherARN)
	a.Equal("urn:air:example.com:tool-1:mcp", *first.PublicIdentifier)
	a.Equal(agentregistrytypes.AssociationStatusApproved, first.Status)
	a.Equal("012345678901", *first.RecordOwnerAccountID)
	a.NoError(first.Filter())

	second := resources[1].(*AgentRegistryPublisherAssociation)
	a.Equal(testARRecordARN2, *second.RecordARN)
	a.Equal(agentregistrytypes.AssociationStatusPendingApproval, second.Status)
	a.NoError(second.Filter())

	other := resources[2].(*AgentRegistryPublisherAssociation)
	a.Equal("999999999999", *other.RecordOwnerAccountID)
	a.EqualError(other.Filter(), "association was created by another account")
}

func Test_Mock_AgentRegistryPublisherAssociation_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	lister := &AgentRegistryPublisherAssociationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), agentRegistryUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AgentRegistryPublisherAssociation_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	listErr := testAgentRegistryAccessDenied("ListPublisherAssociations")
	mockSvc.EXPECT().
		ListPublisherAssociations(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AgentRegistryPublisherAssociationLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)
}

func Test_Mock_AgentRegistryPublisherAssociation_Filter(t *testing.T) {
	cases := []struct {
		name      string
		owner     *string
		accountID string
		wantErr   bool
	}{
		{name: "own record", owner: ptr.String("012345678901"), accountID: "012345678901"},
		{name: "other account", owner: ptr.String("999999999999"), accountID: "012345678901", wantErr: true},
		// When either account is unknown, the association is kept rather than skipped silently.
		{name: "owner unknown", accountID: "012345678901"},
		{name: "account unknown", owner: ptr.String("999999999999")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			association := &AgentRegistryPublisherAssociation{
				RecordARN:            ptr.String(testARRecordARN1),
				RecordOwnerAccountID: c.owner,
				accountID:            c.accountID,
			}

			if c.wantErr {
				assert.Error(t, association.Filter())
			} else {
				assert.NoError(t, association.Filter())
			}
		})
	}
}

func Test_Mock_AgentRegistryPublisherAssociation_Properties(t *testing.T) {
	a := assert.New(t)

	association := &AgentRegistryPublisherAssociation{
		RecordARN:            ptr.String(testARRecordARN1),
		PublisherARN:         ptr.String(testARPublisherARN1),
		PublicIdentifier:     ptr.String("urn:air:example.com:tool-1:mcp"),
		Status:               agentregistrytypes.AssociationStatusSuspended,
		RecordOwnerAccountID: ptr.String("012345678901"),
	}

	props := association.Properties()

	a.Equal(testARRecordARN1, props.Get("RecordARN"))
	a.Equal(testARPublisherARN1, props.Get("PublisherARN"))
	a.Equal("urn:air:example.com:tool-1:mcp", props.Get("PublicIdentifier"))
	a.Equal("SUSPENDED", props.Get("Status"))
	a.Equal("012345678901", props.Get("RecordOwnerAccountID"))
	a.Equal("urn:air:example.com:tool-1:mcp", association.String())

	a.Equal(testARRecordARN1, (&AgentRegistryPublisherAssociation{RecordARN: ptr.String(testARRecordARN1)}).String())
	a.Equal("", (&AgentRegistryPublisherAssociation{}).String())
}

func Test_Mock_AgentRegistryPublisherAssociation_Remove(t *testing.T) {
	accessDenied := testAgentRegistryAccessDenied("DisassociatePublisher")

	cases := []struct {
		name         string
		err          error
		wantErr      error
		wantAttempts int
	}{
		{name: "removed", wantAttempts: 1},
		{name: "already gone", err: testAgentRegistryNotFound("DisassociatePublisher")},
		{name: "access denied", err: accessDenied, wantErr: accessDenied},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			var out *agentregistrycontrol.DisassociatePublisherOutput
			if c.err == nil {
				out = &agentregistrycontrol.DisassociatePublisherOutput{}
			}
			mockSvc.EXPECT().
				DisassociatePublisher(gomock.Any(), gomock.Eq(&agentregistrycontrol.DisassociatePublisherInput{
					RecordArn: ptr.String(testARRecordARN1),
				})).
				Return(out, c.err)

			association := &AgentRegistryPublisherAssociation{
				svc:       mockSvc,
				RecordARN: ptr.String(testARRecordARN1),
			}

			err := association.Remove(context.TODO())
			if c.wantErr == nil {
				a.Nil(err)
			} else {
				a.ErrorIs(err, c.wantErr)
				a.ErrorIs(association.removeErr, c.wantErr)
			}
			a.Equal(c.wantAttempts, association.attempts)
		})
	}
}

// The list is eventually consistent, so a removed association may stay listed for a while. That is bounded:
// once it has been seen too often, HandleWait fails so the removal is retried, and the retries are capped.
func Test_Mock_AgentRegistryPublisherAssociation_HandleWaitCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)
	mockSvc.EXPECT().
		DisassociatePublisher(gomock.Any(), gomock.Any()).
		Return(&agentregistrycontrol.DisassociatePublisherOutput{}, nil).
		Times(agentRegistryMaxAttempts)

	association := &AgentRegistryPublisherAssociation{
		svc:       mockSvc,
		RecordARN: ptr.String(testARRecordARN1),
		Status:    agentregistrytypes.AssociationStatusApproved,
	}

	for range agentRegistryMaxAttempts {
		a.Nil(association.Remove(context.TODO()))

		for range agentRegistryMaxChecks {
			a.Nil(association.HandleWait(context.TODO()))
		}

		err := association.HandleWait(context.TODO())
		a.EqualError(err, "publisher association is still listed after removal, status is APPROVED")
	}

	// No further removal is started: DisassociatePublisher has no expectation left.
	capErr := association.Remove(context.TODO())
	a.EqualError(capErr, fmt.Sprintf("removing the publisher association did not complete after %d attempts",
		agentRegistryMaxAttempts))
	a.ErrorIs(association.HandleWait(context.TODO()), capErr)
}

// A Failed item gets Remove and then HandleWait in one pass; once capped, the Remove error is what is reported.
func Test_Mock_AgentRegistryPublisherAssociation_HandleWaitReportsRemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	removeErr := testAgentRegistryAccessDenied("DisassociatePublisher")
	mockSvc.EXPECT().
		DisassociatePublisher(gomock.Any(), gomock.Any()).
		Return(nil, removeErr)

	association := &AgentRegistryPublisherAssociation{
		svc:       mockSvc,
		RecordARN: ptr.String(testARRecordARN1),
	}
	association.checks = agentRegistryMaxChecks

	a.ErrorIs(association.Remove(context.TODO()), removeErr)
	a.ErrorIs(association.HandleWait(context.TODO()), removeErr)
}
