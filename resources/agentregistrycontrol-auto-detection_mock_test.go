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
	libnuke "github.com/ekristen/libnuke/pkg/nuke"
	"github.com/ekristen/libnuke/pkg/queue"
	"github.com/ekristen/libnuke/pkg/resource"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_agentregistrycontrol"
)

// testARAutoDetection returns account-scoped auto-detection settings for a registry.
func testARAutoDetection(enabled bool) *agentregistrytypes.AutoDetection {
	return &agentregistrytypes.AutoDetection{
		Configuration: &agentregistrytypes.AutoDetectionConfiguration{
			Enabled: ptr.Bool(enabled),
			Scope:   agentregistrytypes.AutoDetectionScopeAccount,
		},
		Status: agentregistrytypes.AutoDetectionStatusActive,
	}
}

// testARRegistryWithAutoDetection is a registry with auto-detection turned on, in the given status.
func testARRegistryWithAutoDetection(status agentregistrytypes.RegistryStatus) *agentregistrycontrol.GetRegistryOutput {
	return &agentregistrycontrol.GetRegistryOutput{
		RegistryId:    ptr.String("reg-1"),
		Status:        status,
		AutoDetection: testARAutoDetection(true),
	}
}

// testARDisableInput is the update that turns auto-detection off for reg-1.
func testARDisableInput(visibility agentregistrytypes.RecordVisibilityConfigurationUpdate) *agentregistrycontrol.UpdateRegistryInput {
	return &agentregistrycontrol.UpdateRegistryInput{
		RegistryId: ptr.String("reg-1"),
		AutoDetectionConfiguration: &agentregistrytypes.UpdatedAutoDetectionConfiguration{
			OptionalValue: &agentregistrytypes.AutoDetectionConfiguration{
				Enabled: ptr.Bool(false),
				Scope:   agentregistrytypes.AutoDetectionScopeAccount,
			},
		},
		RecordVisibilityConfiguration: visibility,
	}
}

// testARNoRecords expects a records listing of reg-1 with no quarantined records.
func testARNoRecords(mockSvc *mock_agentregistrycontrol.MockAgentRegistryAPI) *gomock.Call {
	return mockSvc.EXPECT().
		ListRegistryRecords(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistryRecordsInput{
			RegistryId: ptr.String("reg-1"),
			MaxResults: ptr.Int32(100),
		}), gomock.Any()).
		Return(&agentregistrycontrol.ListRegistryRecordsOutput{
			RegistryRecords: []agentregistrytypes.RegistryRecordSummary{
				{RecordId: ptr.String("rec-1"), Status: agentregistrytypes.RegistryRecordStatusApproved},
			},
		}, nil)
}

func Test_Mock_AgentRegistryAutoDetection_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListRegistries(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistriesInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListRegistriesOutput{
				Registries: []agentregistrytypes.RegistrySummary{
					{
						RegistryId:    ptr.String("reg-1"),
						Name:          ptr.String("registry-1"),
						RegistryArn:   ptr.String(testARRegistryARN1),
						Status:        agentregistrytypes.RegistryStatusReady,
						AutoDetection: testARAutoDetection(true),
						CreatedAt:     &created,
					},
					// Turned off, or never configured: nothing to turn off.
					{
						RegistryId:    ptr.String("reg-off"),
						AutoDetection: testARAutoDetection(false),
					},
					{RegistryId: ptr.String("reg-none")},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListTagsForResourceInput{
				ResourceArn: ptr.String(testARRegistryARN1),
			})).
			Return(&agentregistrycontrol.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListRegistries(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistriesInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListRegistriesOutput{
				Registries: []agentregistrytypes.RegistrySummary{
					{
						RegistryId:  ptr.String("reg-2"),
						Name:        ptr.String("registry-2"),
						RegistryArn: ptr.String(testARRegistryARN2),
						Status:      agentregistrytypes.RegistryStatusUpdateFailed,
						AutoDetection: &agentregistrytypes.AutoDetection{
							Configuration: &agentregistrytypes.AutoDetectionConfiguration{
								Enabled: ptr.Bool(true),
								Scope:   agentregistrytypes.AutoDetectionScopeOrganization,
							},
							Status: agentregistrytypes.AutoDetectionStatusInactive,
						},
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListTagsForResourceInput{
				ResourceArn: ptr.String(testARRegistryARN2),
			})).
			Return(nil, testAgentRegistryAccessDenied("ListTagsForResource")),
	)

	lister := &AgentRegistryAutoDetectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*AgentRegistryAutoDetection)
	a.Equal("reg-1", *first.RegistryID)
	a.Equal("registry-1", *first.RegistryName)
	a.Equal(testARRegistryARN1, *first.RegistryARN)
	a.Equal(agentregistrytypes.RegistryStatusReady, first.RegistryStatus)
	a.Equal(agentregistrytypes.AutoDetectionScopeAccount, first.Scope)
	a.Equal(agentregistrytypes.AutoDetectionStatusActive, first.Status)
	a.Equal(created, *first.CreatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	// Auto-detection that is on but INACTIVE still blocks deletion, so it is listed too. A failed tag
	// lookup keeps the item without tags.
	second := resources[1].(*AgentRegistryAutoDetection)
	a.Equal("reg-2", *second.RegistryID)
	a.Equal(agentregistrytypes.AutoDetectionScopeOrganization, second.Scope)
	a.Equal(agentregistrytypes.AutoDetectionStatusInactive, second.Status)
	a.Nil(second.Tags)
}

func Test_Mock_AgentRegistryAutoDetection_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	lister := &AgentRegistryAutoDetectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), agentRegistryUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AgentRegistryAutoDetection_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	listErr := testAgentRegistryAccessDenied("ListRegistries")
	mockSvc.EXPECT().
		ListRegistries(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AgentRegistryAutoDetectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)
}

func Test_Mock_AgentRegistryAutoDetection_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	ad := &AgentRegistryAutoDetection{
		RegistryID:     ptr.String("reg-1"),
		RegistryName:   ptr.String("registry-1"),
		RegistryARN:    ptr.String(testARRegistryARN1),
		RegistryStatus: agentregistrytypes.RegistryStatusReady,
		Scope:          agentregistrytypes.AutoDetectionScopeAccount,
		Status:         agentregistrytypes.AutoDetectionStatusActive,
		CreatedAt:      &created,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := ad.Properties()

	a.Equal("reg-1", props.Get("RegistryID"))
	a.Equal("registry-1", props.Get("RegistryName"))
	a.Equal(testARRegistryARN1, props.Get("RegistryARN"))
	a.Equal("READY", props.Get("RegistryStatus"))
	a.Equal("ACCOUNT", props.Get("Scope"))
	a.Equal("ACTIVE", props.Get("Status"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("reg-1", ad.String())

	a.Equal("", (&AgentRegistryAutoDetection{}).String())
}

func Test_Mock_AgentRegistryAutoDetection_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			GetRegistry(gomock.Any(), gomock.Eq(&agentregistrycontrol.GetRegistryInput{
				RegistryId: ptr.String("reg-1"),
			})).
			Return(testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusReady), nil),
		testARNoRecords(mockSvc),
		mockSvc.EXPECT().
			UpdateRegistry(gomock.Any(), gomock.Eq(testARDisableInput(nil))).
			Return(&agentregistrycontrol.UpdateRegistryOutput{Status: agentregistrytypes.RegistryStatusUpdating}, nil),
	)

	ad := &AgentRegistryAutoDetection{
		svc:        mockSvc,
		RegistryID: ptr.String("reg-1"),
	}

	a.Nil(ad.Remove(context.TODO()))
	a.Equal(1, ad.attempts)
}

func Test_Mock_AgentRegistryAutoDetection_RemoveRegistryStates(t *testing.T) {
	getErr := testAgentRegistryErr("GetRegistry", &agentregistrytypes.ThrottlingException{Message: ptr.String("slow down")})

	cases := []struct {
		name     string
		out      *agentregistrycontrol.GetRegistryOutput
		getErr   error
		wantNil  bool
		wantHold bool
		wantMsg  string
	}{
		{name: "gone", getErr: testAgentRegistryNotFound("GetRegistry"), wantNil: true},
		{name: "get error", getErr: getErr, wantMsg: "slow down"},
		{
			name:    "already off",
			out:     &agentregistrycontrol.GetRegistryOutput{Status: agentregistrytypes.RegistryStatusReady},
			wantNil: true,
		},
		{name: "creating", out: testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusCreating), wantHold: true},
		{name: "updating", out: testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusUpdating), wantHold: true},
		{
			name:    "create failed",
			out:     testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusCreateFailed),
			wantMsg: "auto-detection can't be turned off, registry status is CREATE_FAILED",
		},
		{
			name:    "delete failed",
			out:     testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusDeleteFailed),
			wantMsg: "auto-detection can't be turned off, registry status is DELETE_FAILED",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			// Only GetRegistry is expected: no records are listed and no update is sent.
			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)
			mockSvc.EXPECT().
				GetRegistry(gomock.Any(), gomock.Any()).
				Return(c.out, c.getErr)

			ad := &AgentRegistryAutoDetection{
				svc:        mockSvc,
				RegistryID: ptr.String("reg-1"),
			}

			err := ad.Remove(context.TODO())
			a.Equal(0, ad.attempts)

			var hold liberrors.ErrHoldResource
			switch {
			case c.wantNil:
				a.Nil(err)
			case c.wantHold:
				a.True(errors.As(err, &hold))
			default:
				a.False(errors.As(err, &hold))
				a.ErrorContains(err, c.wantMsg)
			}
		})
	}
}

// After a failed update that left a record visibility change pending, the service refuses any update that
// doesn't restate it, so turning auto-detection off would never succeed without sending it again.
func Test_Mock_AgentRegistryAutoDetection_RemovePendingVisibility(t *testing.T) {
	document := ptr.String(`{"version":"1"}`)

	cases := []struct {
		name       string
		status     agentregistrytypes.RegistryStatus
		state      *agentregistrytypes.RecordVisibilityConfigurationState
		visibility agentregistrytypes.RecordVisibilityConfigurationUpdate
	}{
		{
			name:   "pending put",
			status: agentregistrytypes.RegistryStatusUpdateFailed,
			state: &agentregistrytypes.RecordVisibilityConfigurationState{
				Pending: &agentregistrytypes.PendingRecordVisibilityConfiguration{
					Change:   agentregistrytypes.RecordVisibilityConfigurationChangePut,
					Document: document,
				},
			},
			visibility: &agentregistrytypes.RecordVisibilityConfigurationUpdateMemberPut{
				Value: agentregistrytypes.RecordVisibilityConfigurationPut{Document: document},
			},
		},
		{
			name:   "pending delete",
			status: agentregistrytypes.RegistryStatusUpdateFailed,
			state: &agentregistrytypes.RecordVisibilityConfigurationState{
				Current: &agentregistrytypes.CurrentRecordVisibilityConfiguration{
					Document: document,
					Revision: ptr.String("rev-1"),
				},
				Pending: &agentregistrytypes.PendingRecordVisibilityConfiguration{
					Change: agentregistrytypes.RecordVisibilityConfigurationChangeDelete,
				},
			},
			visibility: &agentregistrytypes.RecordVisibilityConfigurationUpdateMemberDelete{},
		},
		{
			name:   "failed without pending change",
			status: agentregistrytypes.RegistryStatusUpdateFailed,
			state: &agentregistrytypes.RecordVisibilityConfigurationState{
				Current: &agentregistrytypes.CurrentRecordVisibilityConfiguration{
					Document: document,
					Revision: ptr.String("rev-1"),
				},
			},
		},
		{
			// Only a failed update leaves a change that has to be restated.
			name:   "ready",
			status: agentregistrytypes.RegistryStatusReady,
			state: &agentregistrytypes.RecordVisibilityConfigurationState{
				Pending: &agentregistrytypes.PendingRecordVisibilityConfiguration{
					Change: agentregistrytypes.RecordVisibilityConfigurationChangeDelete,
				},
			},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			current := testARRegistryWithAutoDetection(c.status)
			current.RecordVisibilityConfigurationState = c.state

			gomock.InOrder(
				mockSvc.EXPECT().
					GetRegistry(gomock.Any(), gomock.Any()).
					Return(current, nil),
				testARNoRecords(mockSvc),
				mockSvc.EXPECT().
					UpdateRegistry(gomock.Any(), gomock.Eq(testARDisableInput(c.visibility))).
					Return(&agentregistrycontrol.UpdateRegistryOutput{}, nil),
			)

			ad := &AgentRegistryAutoDetection{
				svc:        mockSvc,
				RegistryID: ptr.String("reg-1"),
			}

			a.Nil(ad.Remove(context.TODO()))
		})
	}
}

func Test_Mock_AgentRegistryAutoDetection_PendingVisibilityUpdate(t *testing.T) {
	a := assert.New(t)

	a.Nil(agentRegistryPendingVisibilityUpdate(nil))
	a.Nil(agentRegistryPendingVisibilityUpdate(&agentregistrytypes.RecordVisibilityConfigurationState{}))

	// A put without a document can't be restated.
	a.Nil(agentRegistryPendingVisibilityUpdate(&agentregistrytypes.RecordVisibilityConfigurationState{
		Pending: &agentregistrytypes.PendingRecordVisibilityConfiguration{
			Change: agentregistrytypes.RecordVisibilityConfigurationChangePut,
		},
	}))

	// A change type this SDK version doesn't know is left alone.
	a.Nil(agentRegistryPendingVisibilityUpdate(&agentregistrytypes.RecordVisibilityConfigurationState{
		Pending: &agentregistrytypes.PendingRecordVisibilityConfiguration{
			Change: "SOME_NEW_CHANGE",
		},
	}))
}

// The service keeps auto-detection on while a quarantine this registry placed is in force. Those are lifted
// and Remove holds; quarantines another registry placed are left alone because they don't block the update.
func Test_Mock_AgentRegistryAutoDetection_RemoveLiftsQuarantines(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)
	quarantinedAt := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)

	gomock.InOrder(
		mockSvc.EXPECT().
			GetRegistry(gomock.Any(), gomock.Any()).
			Return(testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusReady), nil),
		mockSvc.EXPECT().
			ListRegistryRecords(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistryRecordsInput{
				RegistryId: ptr.String("reg-1"),
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListRegistryRecordsOutput{
				RegistryRecords: []agentregistrytypes.RegistryRecordSummary{
					{RecordId: ptr.String("rec-placed"), QuarantineStatus: agentregistrytypes.QuarantineStatusQuarantined},
					{RecordId: ptr.String("rec-clear")},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			GetRegistryRecord(gomock.Any(), gomock.Eq(&agentregistrycontrol.GetRegistryRecordInput{
				RegistryId: ptr.String("reg-1"),
				RecordId:   ptr.String("rec-placed"),
			})).
			Return(&agentregistrycontrol.GetRegistryRecordOutput{
				QuarantineStatus: agentregistrytypes.QuarantineStatusQuarantined,
				QuarantinedBy:    ptr.String("012345678901"),
				QuarantinedAt:    &quarantinedAt,
			}, nil),
		mockSvc.EXPECT().
			UnquarantineRegisteredWorkload(gomock.Any(), gomock.Eq(&agentregistrycontrol.UnquarantineRegisteredWorkloadInput{
				RegistryId: ptr.String("reg-1"),
				RecordId:   ptr.String("rec-placed"),
			})).
			Return(&agentregistrycontrol.UnquarantineRegisteredWorkloadOutput{
				QuarantineStatus: agentregistrytypes.QuarantineStatusUnquarantining,
			}, nil),
		mockSvc.EXPECT().
			ListRegistryRecords(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistryRecordsInput{
				RegistryId: ptr.String("reg-1"),
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListRegistryRecordsOutput{
				RegistryRecords: []agentregistrytypes.RegistryRecordSummary{
					{RecordId: ptr.String("rec-followed"), QuarantineStatus: agentregistrytypes.QuarantineStatusQuarantined},
				},
			}, nil),
		// Only the record that placed a quarantine reports who placed it.
		mockSvc.EXPECT().
			GetRegistryRecord(gomock.Any(), gomock.Eq(&agentregistrycontrol.GetRegistryRecordInput{
				RegistryId: ptr.String("reg-1"),
				RecordId:   ptr.String("rec-followed"),
			})).
			Return(&agentregistrycontrol.GetRegistryRecordOutput{
				QuarantineStatus: agentregistrytypes.QuarantineStatusQuarantined,
			}, nil),
	)

	ad := &AgentRegistryAutoDetection{
		svc:        mockSvc,
		RegistryID: ptr.String("reg-1"),
	}

	err := ad.Remove(context.TODO())

	var hold liberrors.ErrHoldResource
	a.True(errors.As(err, &hold))
	a.ErrorContains(err, "waiting for 1 quarantines placed by this registry to be lifted")
	a.Equal(0, ad.attempts)
}

func Test_Mock_AgentRegistryAutoDetection_RemoveQuarantineStates(t *testing.T) {
	quarantinedAt := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)

	cases := []struct {
		name     string
		record   *agentregistrycontrol.GetRegistryRecordOutput
		getErr   error
		wantHold bool
	}{
		{
			// Quarantining ends in QUARANTINED, which is then lifted; it can't be lifted yet.
			name: "quarantining",
			record: &agentregistrycontrol.GetRegistryRecordOutput{
				QuarantineStatus: agentregistrytypes.QuarantineStatusQuarantining,
				QuarantinedAt:    &quarantinedAt,
			},
			wantHold: true,
		},
		{
			name: "unquarantining",
			record: &agentregistrycontrol.GetRegistryRecordOutput{
				QuarantineStatus: agentregistrytypes.QuarantineStatusUnquarantining,
				QuarantinedBy:    ptr.String("012345678901"),
			},
			wantHold: true,
		},
		{
			name:   "lifted meanwhile",
			record: &agentregistrycontrol.GetRegistryRecordOutput{},
		},
		{
			name:   "record gone",
			getErr: testAgentRegistryNotFound("GetRegistryRecord"),
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			calls := []any{
				mockSvc.EXPECT().
					GetRegistry(gomock.Any(), gomock.Any()).
					Return(testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusReady), nil),
				mockSvc.EXPECT().
					ListRegistryRecords(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(&agentregistrycontrol.ListRegistryRecordsOutput{
						RegistryRecords: []agentregistrytypes.RegistryRecordSummary{
							{RecordId: ptr.String("rec-1"), QuarantineStatus: agentregistrytypes.QuarantineStatusQuarantining},
						},
					}, nil),
				mockSvc.EXPECT().
					GetRegistryRecord(gomock.Any(), gomock.Any()).
					Return(c.record, c.getErr),
			}
			if !c.wantHold {
				calls = append(calls, mockSvc.EXPECT().
					UpdateRegistry(gomock.Any(), gomock.Eq(testARDisableInput(nil))).
					Return(&agentregistrycontrol.UpdateRegistryOutput{}, nil))
			}
			gomock.InOrder(calls...)

			ad := &AgentRegistryAutoDetection{
				svc:        mockSvc,
				RegistryID: ptr.String("reg-1"),
			}

			err := ad.Remove(context.TODO())

			var hold liberrors.ErrHoldResource
			if c.wantHold {
				a.True(errors.As(err, &hold))
				return
			}

			a.Nil(err)
			a.Equal(1, ad.attempts)
		})
	}
}

func Test_Mock_AgentRegistryAutoDetection_RemoveQuarantineErrors(t *testing.T) {
	listErr := testAgentRegistryAccessDenied("ListRegistryRecords")
	getErr := testAgentRegistryAccessDenied("GetRegistryRecord")
	unquarantineErr := testAgentRegistryConflict("UnquarantineRegisteredWorkload")

	cases := []struct {
		name            string
		listErr         error
		getErr          error
		unquarantineErr error
		wantErr         error
	}{
		{name: "list records", listErr: listErr, wantErr: listErr},
		{name: "get record", getErr: getErr, wantErr: getErr},
		{name: "unquarantine", unquarantineErr: unquarantineErr, wantErr: unquarantineErr},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			mockSvc.EXPECT().
				GetRegistry(gomock.Any(), gomock.Any()).
				Return(testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusReady), nil)

			var listOut *agentregistrycontrol.ListRegistryRecordsOutput
			if c.listErr == nil {
				listOut = &agentregistrycontrol.ListRegistryRecordsOutput{
					RegistryRecords: []agentregistrytypes.RegistryRecordSummary{
						{RecordId: ptr.String("rec-1"), QuarantineStatus: agentregistrytypes.QuarantineStatusQuarantined},
					},
				}
			}
			mockSvc.EXPECT().
				ListRegistryRecords(gomock.Any(), gomock.Any(), gomock.Any()).
				Return(listOut, c.listErr)

			if c.listErr == nil {
				var getOut *agentregistrycontrol.GetRegistryRecordOutput
				if c.getErr == nil {
					getOut = &agentregistrycontrol.GetRegistryRecordOutput{
						QuarantineStatus: agentregistrytypes.QuarantineStatusQuarantined,
						QuarantinedBy:    ptr.String("012345678901"),
					}
				}
				mockSvc.EXPECT().
					GetRegistryRecord(gomock.Any(), gomock.Any()).
					Return(getOut, c.getErr)
			}

			if c.unquarantineErr != nil {
				mockSvc.EXPECT().
					UnquarantineRegisteredWorkload(gomock.Any(), gomock.Any()).
					Return(nil, c.unquarantineErr)
			}

			ad := &AgentRegistryAutoDetection{
				svc:        mockSvc,
				RegistryID: ptr.String("reg-1"),
			}

			err := ad.Remove(context.TODO())
			a.ErrorIs(err, c.wantErr)
			a.ErrorIs(ad.removeErr, c.wantErr)

			var hold liberrors.ErrHoldResource
			a.False(errors.As(err, &hold))
		})
	}
}

// A registry that was deleted while its records were being listed has nothing left to lift.
func Test_Mock_AgentRegistryAutoDetection_RemoveRecordsGone(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			GetRegistry(gomock.Any(), gomock.Any()).
			Return(testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusReady), nil),
		mockSvc.EXPECT().
			ListRegistryRecords(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(nil, testAgentRegistryNotFound("ListRegistryRecords")),
		mockSvc.EXPECT().
			UpdateRegistry(gomock.Any(), gomock.Any()).
			Return(nil, testAgentRegistryNotFound("UpdateRegistry")),
	)

	ad := &AgentRegistryAutoDetection{
		svc:        mockSvc,
		RegistryID: ptr.String("reg-1"),
	}

	a.Nil(ad.Remove(context.TODO()))
	a.Equal(0, ad.attempts)
}

// Lifting a quarantine that never finishes can only hold so often, because a hold never times out.
func Test_Mock_AgentRegistryAutoDetection_RemoveQuarantineHoldCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	mockSvc.EXPECT().
		GetRegistry(gomock.Any(), gomock.Any()).
		Return(testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusReady), nil).
		Times(agentRegistryMaxChecks + 1)
	mockSvc.EXPECT().
		ListRegistryRecords(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&agentregistrycontrol.ListRegistryRecordsOutput{
			RegistryRecords: []agentregistrytypes.RegistryRecordSummary{
				{RecordId: ptr.String("rec-1"), QuarantineStatus: agentregistrytypes.QuarantineStatusUnquarantining},
			},
		}, nil).
		Times(agentRegistryMaxChecks + 1)
	mockSvc.EXPECT().
		GetRegistryRecord(gomock.Any(), gomock.Any()).
		Return(&agentregistrycontrol.GetRegistryRecordOutput{
			QuarantineStatus: agentregistrytypes.QuarantineStatusUnquarantining,
			QuarantinedBy:    ptr.String("012345678901"),
		}, nil).
		Times(agentRegistryMaxChecks + 1)

	ad := &AgentRegistryAutoDetection{
		svc:        mockSvc,
		RegistryID: ptr.String("reg-1"),
	}

	var hold liberrors.ErrHoldResource
	for range agentRegistryMaxChecks {
		a.True(errors.As(ad.Remove(context.TODO()), &hold))
	}

	err := ad.Remove(context.TODO())
	a.Error(err)
	a.False(errors.As(err, &hold))
	a.ErrorContains(err, fmt.Sprintf("still the case after %d checks", agentRegistryMaxChecks))
}

func Test_Mock_AgentRegistryAutoDetection_RemoveUpdateError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	updateErr := testAgentRegistryConflict("UpdateRegistry")
	gomock.InOrder(
		mockSvc.EXPECT().
			GetRegistry(gomock.Any(), gomock.Any()).
			Return(testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusReady), nil),
		testARNoRecords(mockSvc),
		mockSvc.EXPECT().
			UpdateRegistry(gomock.Any(), gomock.Any()).
			Return(nil, updateErr),
		// The same pass's HandleWait reports the update's error.
		mockSvc.EXPECT().
			GetRegistry(gomock.Any(), gomock.Any()).
			Return(testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusReady), nil),
	)

	ad := &AgentRegistryAutoDetection{
		svc:        mockSvc,
		RegistryID: ptr.String("reg-1"),
	}

	a.ErrorIs(ad.Remove(context.TODO()), updateErr)
	a.Equal(0, ad.attempts)

	err := ad.HandleWait(context.TODO())
	a.ErrorIs(err, updateErr)
	a.ErrorContains(err, "status is READY")
}

func Test_Mock_AgentRegistryAutoDetection_HandleWait(t *testing.T) {
	getErr := testAgentRegistryErr("GetRegistry", &agentregistrytypes.ThrottlingException{Message: ptr.String("slow down")})

	off := func(status agentregistrytypes.RegistryStatus) *agentregistrycontrol.GetRegistryOutput {
		return &agentregistrycontrol.GetRegistryOutput{
			Status:        status,
			AutoDetection: testARAutoDetection(false),
		}
	}

	cases := []struct {
		name     string
		out      *agentregistrycontrol.GetRegistryOutput
		getErr   error
		wantNil  bool
		wantWait bool
		wantMsg  string
	}{
		{name: "gone", getErr: testAgentRegistryNotFound("GetRegistry"), wantNil: true},
		{name: "get error", getErr: getErr, wantMsg: "slow down"},
		{name: "off", out: off(agentregistrytypes.RegistryStatusReady), wantNil: true},
		// The update hasn't finished, even though the configuration already reads as off.
		{name: "off but updating", out: off(agentregistrytypes.RegistryStatusUpdating), wantWait: true},
		{name: "updating", out: testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusUpdating), wantWait: true},
		{
			name: "update failed",
			out: &agentregistrycontrol.GetRegistryOutput{
				Status:        agentregistrytypes.RegistryStatusUpdateFailed,
				StatusReason:  ptr.String("internal failure"),
				AutoDetection: testARAutoDetection(true),
			},
			wantMsg: "turning off auto-detection failed, status is UPDATE_FAILED (internal failure)",
		},
		{
			name:    "still on",
			out:     testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusReady),
			wantMsg: "auto-detection is still turned on, status is READY",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)
			mockSvc.EXPECT().
				GetRegistry(gomock.Any(), gomock.Eq(&agentregistrycontrol.GetRegistryInput{
					RegistryId: ptr.String("reg-1"),
				})).
				Return(c.out, c.getErr)

			ad := &AgentRegistryAutoDetection{
				svc:        mockSvc,
				RegistryID: ptr.String("reg-1"),
			}

			err := ad.HandleWait(context.TODO())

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

// A Failed item gets Remove and then HandleWait in the same libnuke pass. When that Remove holds while a
// quarantine is lifted, the item must stay held: libnuke doesn't count Failed as in progress, so the run could
// end while the lift is still under way. Once the registry is gone, the re-list finishes the item.
func Test_Mock_AgentRegistryAutoDetection_FailedItemKeepsHold(t *testing.T) {
	cases := []struct {
		name   string
		listed bool
		want   queue.ItemState
	}{
		{name: "still listed", listed: true, want: queue.ItemStateHold},
		{name: "gone", want: queue.ItemStateFinished},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			calls := []any{
				// The first pass fails on a throttled read, so the item turns Failed.
				mockSvc.EXPECT().
					GetRegistry(gomock.Any(), gomock.Any()).
					Return(nil, testAgentRegistryErr("GetRegistry",
						&agentregistrytypes.ThrottlingException{Message: ptr.String("slow down")})),
				// The Failed pass holds while a quarantine this registry placed is lifted. Its HandleWait
				// makes no call.
				mockSvc.EXPECT().
					GetRegistry(gomock.Any(), gomock.Any()).
					Return(testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusReady), nil),
				mockSvc.EXPECT().
					ListRegistryRecords(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(&agentregistrycontrol.ListRegistryRecordsOutput{
						RegistryRecords: []agentregistrytypes.RegistryRecordSummary{
							{RecordId: ptr.String("rec-1"), QuarantineStatus: agentregistrytypes.QuarantineStatusUnquarantining},
						},
					}, nil),
				mockSvc.EXPECT().
					GetRegistryRecord(gomock.Any(), gomock.Any()).
					Return(&agentregistrycontrol.GetRegistryRecordOutput{
						QuarantineStatus: agentregistrytypes.QuarantineStatusUnquarantining,
						QuarantinedBy:    ptr.String("012345678901"),
					}, nil),
			}
			if c.listed {
				calls = append(calls,
					// The next pass of the held item finds the quarantine lifted and sends the update.
					mockSvc.EXPECT().
						GetRegistry(gomock.Any(), gomock.Any()).
						Return(testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusReady), nil),
					testARNoRecords(mockSvc),
					mockSvc.EXPECT().
						UpdateRegistry(gomock.Any(), gomock.Eq(testARDisableInput(nil))).
						Return(&agentregistrycontrol.UpdateRegistryOutput{}, nil),
					// With the hold over, HandleWait checks the update again.
					mockSvc.EXPECT().
						GetRegistry(gomock.Any(), gomock.Any()).
						Return(testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusUpdating), nil),
				)
			}
			gomock.InOrder(calls...)

			ad := &AgentRegistryAutoDetection{
				svc:        mockSvc,
				RegistryID: ptr.String("reg-1"),
			}

			item := &queue.Item{
				Resource: ad,
				State:    queue.ItemStateNew,
				Type:     AgentRegistryAutoDetectionResource,
				Owner:    "us-east-2",
			}

			n := libnuke.New(&libnuke.Parameters{}, nil, nil)
			n.HandleRemove(context.TODO(), item)
			a.Equal(queue.ItemStateFailed, item.GetState())

			var listed []resource.Resource
			if c.listed {
				listed = append(listed, &AgentRegistryAutoDetection{RegistryID: ptr.String("reg-1")})
			}

			testAgentRegistryFailedPass(item, listed...)
			a.Equal(c.want, item.GetState())

			if !c.listed {
				return
			}

			// A held item only gets HandleRemove in a pass.
			n.HandleRemove(context.TODO(), item)
			a.Equal(queue.ItemStatePending, item.GetState())

			var wait liberrors.ErrWaitResource
			a.True(errors.As(ad.HandleWait(context.TODO()), &wait))
		})
	}
}

func Test_Mock_AgentRegistryAutoDetection_HandleWaitCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	mockSvc.EXPECT().
		GetRegistry(gomock.Any(), gomock.Any()).
		Return(testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusUpdating), nil).
		Times(agentRegistryMaxChecks + 1)

	ad := &AgentRegistryAutoDetection{
		svc:        mockSvc,
		RegistryID: ptr.String("reg-1"),
	}
	ad.accepted()

	var wait liberrors.ErrWaitResource
	for range agentRegistryMaxChecks {
		a.True(errors.As(ad.HandleWait(context.TODO()), &wait))
	}

	err := ad.HandleWait(context.TODO())
	a.False(errors.As(err, &wait))
	a.ErrorContains(err, fmt.Sprintf("turning off auto-detection did not finish after %d checks", agentRegistryMaxChecks))
}

// Each pass of a Failed item is Remove then HandleWait. Once every attempt is used, Remove sends no more
// updates and both return the same plain error.
func Test_Mock_AgentRegistryAutoDetection_RemoveAttemptsCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	failed := testARRegistryWithAutoDetection(agentregistrytypes.RegistryStatusUpdateFailed)

	ad := &AgentRegistryAutoDetection{
		svc:        mockSvc,
		RegistryID: ptr.String("reg-1"),
	}

	var wait liberrors.ErrWaitResource
	for range agentRegistryMaxAttempts {
		gomock.InOrder(
			mockSvc.EXPECT().
				GetRegistry(gomock.Any(), gomock.Any()).
				Return(failed, nil),
			testARNoRecords(mockSvc),
			mockSvc.EXPECT().
				UpdateRegistry(gomock.Any(), gomock.Any()).
				Return(&agentregistrycontrol.UpdateRegistryOutput{}, nil),
			mockSvc.EXPECT().
				GetRegistry(gomock.Any(), gomock.Any()).
				Return(failed, nil),
		)

		a.NoError(ad.Remove(context.TODO()))

		err := ad.HandleWait(context.TODO())
		a.Error(err)
		a.False(errors.As(err, &wait))
	}

	// No further update is sent: only the HandleWait lookup is expected.
	mockSvc.EXPECT().
		GetRegistry(gomock.Any(), gomock.Any()).
		Return(failed, nil)

	capErr := ad.Remove(context.TODO())
	a.EqualError(capErr, fmt.Sprintf("turning off auto-detection did not complete after %d attempts", agentRegistryMaxAttempts))

	err := ad.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.ErrorContains(err, "UPDATE_FAILED")
	a.False(errors.As(err, &wait))
}
