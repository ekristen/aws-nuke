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
)

const (
	testARRecordARN1 = "arn:aws:agent-registry:us-east-2:012345678901:registry/reg-1/record/rec-1"
	testARRecordARN2 = "arn:aws:agent-registry:us-east-2:012345678901:registry/reg-1/record/rec-2"
	testARRecordARN3 = "arn:aws:agent-registry:us-east-2:012345678901:registry/reg-2/record/rec-3"
)

func Test_Mock_AgentRegistryRegistryRecord_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListRegistries(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistriesInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListRegistriesOutput{
				Registries: []agentregistrytypes.RegistrySummary{
					{RegistryId: ptr.String("reg-1"), Name: ptr.String("registry-1")},
					// Deleted between the two listings: it has no records left.
					{RegistryId: ptr.String("reg-gone"), Name: ptr.String("registry-gone")},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListRegistryRecords(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistryRecordsInput{
				RegistryId: ptr.String("reg-1"),
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListRegistryRecordsOutput{
				RegistryRecords: []agentregistrytypes.RegistryRecordSummary{
					{
						RecordId:               ptr.String("rec-1"),
						Name:                   ptr.String("record-1"),
						RecordArn:              ptr.String(testARRecordARN1),
						RecordType:             agentregistrytypes.RecordTypeMcp,
						RecordVersion:          ptr.String("1.0"),
						Status:                 agentregistrytypes.RegistryRecordStatusApproved,
						CreatedByAutoDetection: ptr.Bool(false),
						CreatedAt:              &created,
						UpdatedAt:              &updated,
					},
				},
				NextToken: ptr.String("records-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListTagsForResourceInput{
				ResourceArn: ptr.String(testARRecordARN1),
			})).
			Return(&agentregistrycontrol.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListRegistryRecords(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistryRecordsInput{
				RegistryId: ptr.String("reg-1"),
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("records-2"),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListRegistryRecordsOutput{
				RegistryRecords: []agentregistrytypes.RegistryRecordSummary{
					{
						RecordId:               ptr.String("rec-2"),
						Name:                   ptr.String("record-2"),
						RecordArn:              ptr.String(testARRecordARN2),
						RecordType:             agentregistrytypes.RecordTypeAgent,
						Status:                 agentregistrytypes.RegistryRecordStatusCreatePendingAuth,
						CreatedByAutoDetection: ptr.Bool(true),
						QuarantineStatus:       agentregistrytypes.QuarantineStatusQuarantined,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListTagsForResourceInput{
				ResourceArn: ptr.String(testARRecordARN2),
			})).
			Return(nil, testAgentRegistryAccessDenied("ListTagsForResource")),
		mockSvc.EXPECT().
			ListRegistryRecords(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistryRecordsInput{
				RegistryId: ptr.String("reg-gone"),
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(nil, testAgentRegistryNotFound("ListRegistryRecords")),
		mockSvc.EXPECT().
			ListRegistries(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistriesInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListRegistriesOutput{
				Registries: []agentregistrytypes.RegistrySummary{
					{RegistryId: ptr.String("reg-2"), Name: ptr.String("registry-2")},
				},
			}, nil),
		mockSvc.EXPECT().
			ListRegistryRecords(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistryRecordsInput{
				RegistryId: ptr.String("reg-2"),
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&agentregistrycontrol.ListRegistryRecordsOutput{
				RegistryRecords: []agentregistrytypes.RegistryRecordSummary{
					{RecordId: ptr.String("rec-3"), RecordArn: ptr.String(testARRecordARN3)},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListTagsForResourceInput{
				ResourceArn: ptr.String(testARRecordARN3),
			})).
			Return(&agentregistrycontrol.ListTagsForResourceOutput{}, nil),
	)

	lister := &AgentRegistryRegistryRecordLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 3)

	first := resources[0].(*AgentRegistryRegistryRecord)
	a.Equal("rec-1", *first.ID)
	a.Equal("record-1", *first.Name)
	a.Equal(testARRecordARN1, *first.ARN)
	a.Equal("reg-1", *first.RegistryID)
	a.Equal("registry-1", *first.RegistryName)
	a.Equal(agentregistrytypes.RecordTypeMcp, first.RecordType)
	a.Equal("1.0", *first.RecordVersion)
	a.Equal(agentregistrytypes.RegistryRecordStatusApproved, first.Status)
	a.False(*first.CreatedByAutoDetection)
	a.Empty(first.QuarantineStatus)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	second := resources[1].(*AgentRegistryRegistryRecord)
	a.Equal("rec-2", *second.ID)
	a.Equal(agentregistrytypes.RegistryRecordStatusCreatePendingAuth, second.Status)
	a.True(*second.CreatedByAutoDetection)
	a.Equal(agentregistrytypes.QuarantineStatusQuarantined, second.QuarantineStatus)
	a.Nil(second.Tags)

	third := resources[2].(*AgentRegistryRegistryRecord)
	a.Equal("rec-3", *third.ID)
	a.Equal("reg-2", *third.RegistryID)
	a.Equal("registry-2", *third.RegistryName)
}

func Test_Mock_AgentRegistryRegistryRecord_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	lister := &AgentRegistryRegistryRecordLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), agentRegistryUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AgentRegistryRegistryRecord_ListError(t *testing.T) {
	registriesErr := testAgentRegistryAccessDenied("ListRegistries")
	recordsErr := testAgentRegistryAccessDenied("ListRegistryRecords")

	cases := []struct {
		name          string
		registriesErr error
		recordsErr    error
		wantErr       error
	}{
		{name: "registries", registriesErr: registriesErr, wantErr: registriesErr},
		{name: "records", recordsErr: recordsErr, wantErr: recordsErr},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			var registriesOut *agentregistrycontrol.ListRegistriesOutput
			if c.registriesErr == nil {
				registriesOut = &agentregistrycontrol.ListRegistriesOutput{
					Registries: []agentregistrytypes.RegistrySummary{{RegistryId: ptr.String("reg-1")}},
				}
			}
			mockSvc.EXPECT().
				ListRegistries(gomock.Any(), gomock.Any(), gomock.Any()).
				Return(registriesOut, c.registriesErr)
			if c.recordsErr != nil {
				mockSvc.EXPECT().
					ListRegistryRecords(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(nil, c.recordsErr)
			}

			lister := &AgentRegistryRegistryRecordLister{
				svc: mockSvc,
			}

			resources, err := lister.List(context.TODO(), testListerOpts)
			a.ErrorIs(err, c.wantErr)
			a.Nil(resources)

			var skip liberrors.ErrSkipRequest
			a.False(errors.As(err, &skip))
		})
	}
}

// ListRegistryRecords can refuse with ConflictException. For a registry being deleted only that registry is
// skipped, so the records of the others are still listed. For a registry in any other status the listing fails,
// so the refusal stays visible.
func Test_Mock_AgentRegistryRegistryRecord_ListConflict(t *testing.T) {
	cases := []struct {
		name    string
		status  agentregistrytypes.RegistryStatus
		wantErr bool
	}{
		{name: "deleting", status: agentregistrytypes.RegistryStatusDeleting},
		{name: "create failed", status: agentregistrytypes.RegistryStatusCreateFailed, wantErr: true},
		{name: "ready", status: agentregistrytypes.RegistryStatusReady, wantErr: true},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			conflict := testAgentRegistryConflict("ListRegistryRecords")
			records := func(registryID, recordID, recordARN string) *gomock.Call {
				return mockSvc.EXPECT().
					ListRegistryRecords(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistryRecordsInput{
						RegistryId: ptr.String(registryID),
						MaxResults: ptr.Int32(100),
					}), gomock.Any()).
					Return(&agentregistrycontrol.ListRegistryRecordsOutput{
						RegistryRecords: []agentregistrytypes.RegistryRecordSummary{
							{RecordId: ptr.String(recordID), RecordArn: ptr.String(recordARN)},
						},
					}, nil)
			}
			tags := func(recordARN string) *gomock.Call {
				return mockSvc.EXPECT().
					ListTagsForResource(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListTagsForResourceInput{
						ResourceArn: ptr.String(recordARN),
					})).
					Return(&agentregistrycontrol.ListTagsForResourceOutput{}, nil)
			}

			calls := []any{
				mockSvc.EXPECT().
					ListRegistries(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(&agentregistrycontrol.ListRegistriesOutput{
						Registries: []agentregistrytypes.RegistrySummary{
							{RegistryId: ptr.String("reg-1"), Status: agentregistrytypes.RegistryStatusReady},
							{RegistryId: ptr.String("reg-refused"), Status: c.status},
							{RegistryId: ptr.String("reg-2"), Status: agentregistrytypes.RegistryStatusReady},
						},
					}, nil),
				records("reg-1", "rec-1", testARRecordARN1),
				tags(testARRecordARN1),
				mockSvc.EXPECT().
					ListRegistryRecords(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListRegistryRecordsInput{
						RegistryId: ptr.String("reg-refused"),
						MaxResults: ptr.Int32(100),
					}), gomock.Any()).
					Return(nil, conflict),
			}
			if !c.wantErr {
				calls = append(calls, records("reg-2", "rec-3", testARRecordARN3), tags(testARRecordARN3))
			}
			gomock.InOrder(calls...)

			lister := &AgentRegistryRegistryRecordLister{
				svc: mockSvc,
			}

			resources, err := lister.List(context.TODO(), testListerOpts)
			if c.wantErr {
				a.ErrorIs(err, conflict)
				a.Nil(resources)
				return
			}

			a.NoError(err)
			a.Len(resources, 2)
			a.Equal("rec-1", *resources[0].(*AgentRegistryRegistryRecord).ID)
			a.Equal("rec-3", *resources[1].(*AgentRegistryRegistryRecord).ID)
		})
	}
}

func Test_Mock_AgentRegistryRegistryRecord_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	record := &AgentRegistryRegistryRecord{
		ID:                     ptr.String("rec-1"),
		Name:                   ptr.String("record-1"),
		ARN:                    ptr.String(testARRecordARN1),
		RegistryID:             ptr.String("reg-1"),
		RegistryName:           ptr.String("registry-1"),
		RecordType:             agentregistrytypes.RecordTypeSkill,
		RecordVersion:          ptr.String("2"),
		Status:                 agentregistrytypes.RegistryRecordStatusDraft,
		CreatedByAutoDetection: ptr.Bool(true),
		QuarantineStatus:       agentregistrytypes.QuarantineStatusQuarantined,
		CreatedAt:              &created,
		UpdatedAt:              &created,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := record.Properties()

	a.Equal("rec-1", props.Get("ID"))
	a.Equal("record-1", props.Get("Name"))
	a.Equal(testARRecordARN1, props.Get("ARN"))
	a.Equal("reg-1", props.Get("RegistryID"))
	a.Equal("registry-1", props.Get("RegistryName"))
	a.Equal("SKILL", props.Get("RecordType"))
	a.Equal("2", props.Get("RecordVersion"))
	a.Equal("DRAFT", props.Get("Status"))
	a.Equal("true", props.Get("CreatedByAutoDetection"))
	a.Equal("QUARANTINED", props.Get("QuarantineStatus"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(created.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("rec-1", record.String())

	a.Equal("", (&AgentRegistryRegistryRecord{}).String())
}

func Test_Mock_AgentRegistryRegistryRecord_Remove(t *testing.T) {
	cases := []struct {
		name      string
		deleteErr error
	}{
		{name: "deleted"},
		{name: "already gone", deleteErr: testAgentRegistryNotFound("DeleteRegistryRecord")},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			var out *agentregistrycontrol.DeleteRegistryRecordOutput
			if c.deleteErr == nil {
				out = &agentregistrycontrol.DeleteRegistryRecordOutput{}
			}
			mockSvc.EXPECT().
				DeleteRegistryRecord(gomock.Any(), gomock.Eq(&agentregistrycontrol.DeleteRegistryRecordInput{
					RegistryId: ptr.String("reg-1"),
					RecordId:   ptr.String("rec-1"),
				})).
				Return(out, c.deleteErr)

			record := &AgentRegistryRegistryRecord{
				svc:        mockSvc,
				ID:         ptr.String("rec-1"),
				RegistryID: ptr.String("reg-1"),
			}

			a.Nil(record.Remove(context.TODO()))
		})
	}
}

func Test_Mock_AgentRegistryRegistryRecord_RemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	// An error that isn't about the record's state is returned without looking the record up.
	deleteErr := testAgentRegistryAccessDenied("DeleteRegistryRecord")
	mockSvc.EXPECT().
		DeleteRegistryRecord(gomock.Any(), gomock.Any()).
		Return(nil, deleteErr)

	record := &AgentRegistryRegistryRecord{
		svc:        mockSvc,
		ID:         ptr.String("rec-1"),
		RegistryID: ptr.String("reg-1"),
	}

	a.ErrorIs(record.Remove(context.TODO()), deleteErr)
}

func Test_Mock_AgentRegistryRegistryRecord_RemoveRejected(t *testing.T) {
	getErr := testAgentRegistryErr("GetRegistryRecord", &agentregistrytypes.ThrottlingException{Message: ptr.String("slow down")})

	cases := []struct {
		name       string
		status     agentregistrytypes.RegistryRecordStatus
		quarantine agentregistrytypes.QuarantineStatus
		getErr     error
		wantNil    bool
		wantHold   bool
		wantMsg    string
	}{
		{name: "gone", getErr: testAgentRegistryNotFound("GetRegistryRecord"), wantNil: true},
		{name: "get error", getErr: getErr},
		{name: "creating", status: agentregistrytypes.RegistryRecordStatusCreating, wantHold: true},
		{name: "updating", status: agentregistrytypes.RegistryRecordStatusUpdating, wantHold: true},
		// Only a registry with auto-detection on can lift a quarantine, so holding could last forever.
		{
			name:       "quarantined",
			status:     agentregistrytypes.RegistryRecordStatusApproved,
			quarantine: agentregistrytypes.QuarantineStatusQuarantined,
			wantMsg:    "quarantine status is QUARANTINED",
		},
		{
			name:       "quarantined while updating",
			status:     agentregistrytypes.RegistryRecordStatusUpdating,
			quarantine: agentregistrytypes.QuarantineStatusUnquarantining,
			wantMsg:    "quarantine status is UNQUARANTINING",
		},
		// An auto-detected record while auto-detection is on is a plain error, never a hold.
		{name: "auto-detected", status: agentregistrytypes.RegistryRecordStatusApproved},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			deleteErr := testAgentRegistryConflict("DeleteRegistryRecord")
			var getOut *agentregistrycontrol.GetRegistryRecordOutput
			if c.getErr == nil {
				getOut = &agentregistrycontrol.GetRegistryRecordOutput{Status: c.status, QuarantineStatus: c.quarantine}
			}

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteRegistryRecord(gomock.Any(), gomock.Any()).
					Return(nil, deleteErr),
				mockSvc.EXPECT().
					GetRegistryRecord(gomock.Any(), gomock.Eq(&agentregistrycontrol.GetRegistryRecordInput{
						RegistryId: ptr.String("reg-1"),
						RecordId:   ptr.String("rec-1"),
					})).
					Return(getOut, c.getErr),
			)

			record := &AgentRegistryRegistryRecord{
				svc:        mockSvc,
				ID:         ptr.String("rec-1"),
				RegistryID: ptr.String("reg-1"),
			}

			err := record.Remove(context.TODO())

			var hold liberrors.ErrHoldResource
			switch {
			case c.wantNil:
				a.Nil(err)
			case c.wantHold:
				a.True(errors.As(err, &hold))
			default:
				a.ErrorIs(err, deleteErr)
				a.False(errors.As(err, &hold))
				a.ErrorContains(err, c.wantMsg)
			}
		})
	}
}

// A record that stays busy can only hold so often, because a hold never times out.
func Test_Mock_AgentRegistryRegistryRecord_RemoveHoldCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	mockSvc.EXPECT().
		DeleteRegistryRecord(gomock.Any(), gomock.Any()).
		Return(nil, testAgentRegistryConflict("DeleteRegistryRecord")).
		Times(agentRegistryMaxChecks + 1)
	mockSvc.EXPECT().
		GetRegistryRecord(gomock.Any(), gomock.Any()).
		Return(&agentregistrycontrol.GetRegistryRecordOutput{Status: agentregistrytypes.RegistryRecordStatusCreating}, nil).
		Times(agentRegistryMaxChecks + 1)

	record := &AgentRegistryRegistryRecord{
		svc:        mockSvc,
		ID:         ptr.String("rec-1"),
		RegistryID: ptr.String("reg-1"),
	}

	var hold liberrors.ErrHoldResource
	for range agentRegistryMaxChecks {
		a.True(errors.As(record.Remove(context.TODO()), &hold))
	}

	err := record.Remove(context.TODO())
	a.Error(err)
	a.False(errors.As(err, &hold))
	a.ErrorContains(err, fmt.Sprintf("status is CREATING, still the case after %d checks", agentRegistryMaxChecks))
}

// Test_Mock_AgentRegistryRegistryRecord_StatusMatrix pins, for every status, whether Remove holds after a
// refused delete. Holding on a status that never changes on its own would stall a run, so a status a newer
// SDK adds falls back to a plain error.
func Test_Mock_AgentRegistryRegistryRecord_StatusMatrix(t *testing.T) {
	holds := map[agentregistrytypes.RegistryRecordStatus]bool{
		agentregistrytypes.RegistryRecordStatusCreating: true,
		agentregistrytypes.RegistryRecordStatusUpdating: true,
	}

	statuses := append(agentregistrytypes.RegistryRecordStatus("").Values(), "SOME_NEW_STATUS")
	for _, status := range statuses {
		t.Run(string(status), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			mockSvc.EXPECT().
				DeleteRegistryRecord(gomock.Any(), gomock.Any()).
				Return(nil, testAgentRegistryConflict("DeleteRegistryRecord"))
			mockSvc.EXPECT().
				GetRegistryRecord(gomock.Any(), gomock.Any()).
				Return(&agentregistrycontrol.GetRegistryRecordOutput{Status: status}, nil)

			record := &AgentRegistryRegistryRecord{
				svc:        mockSvc,
				ID:         ptr.String("rec-1"),
				RegistryID: ptr.String("reg-1"),
			}

			err := record.Remove(context.TODO())
			a.Error(err)

			var hold liberrors.ErrHoldResource
			a.Equal(holds[status], errors.As(err, &hold))
		})
	}
}
