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
	"github.com/ekristen/libnuke/pkg/queue"
	"github.com/ekristen/libnuke/pkg/resource"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_agentregistrycontrol"
)

const (
	testARRegistryARN1 = "arn:aws:agent-registry:us-east-2:012345678901:registry/reg-1"
	testARRegistryARN2 = "arn:aws:agent-registry:us-east-2:012345678901:registry/reg-2"
)

func Test_Mock_AgentRegistryRegistry_List(t *testing.T) {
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
					{
						RegistryId:  ptr.String("reg-1"),
						Name:        ptr.String("registry-1"),
						RegistryArn: ptr.String(testARRegistryARN1),
						Status:      agentregistrytypes.RegistryStatusReady,
						Description: ptr.String("first"),
						AutoDetection: &agentregistrytypes.AutoDetection{
							Configuration: &agentregistrytypes.AutoDetectionConfiguration{
								Enabled: ptr.Bool(true),
								Scope:   agentregistrytypes.AutoDetectionScopeAccount,
							},
							Status: agentregistrytypes.AutoDetectionStatusActive,
						},
						CreatedAt: &created,
						UpdatedAt: &updated,
					},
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
						// A registry that is already being deleted is still listed, so it is
						// tracked until it is gone.
						Status:    agentregistrytypes.RegistryStatusDeleting,
						CreatedAt: &created,
						UpdatedAt: &updated,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&agentregistrycontrol.ListTagsForResourceInput{
				ResourceArn: ptr.String(testARRegistryARN2),
			})).
			Return(&agentregistrycontrol.ListTagsForResourceOutput{}, nil),
	)

	lister := &AgentRegistryRegistryLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*AgentRegistryRegistry)
	a.Equal("reg-1", *first.ID)
	a.Equal("registry-1", *first.Name)
	a.Equal(testARRegistryARN1, *first.ARN)
	a.Equal(agentregistrytypes.RegistryStatusReady, first.Status)
	a.Equal("first", *first.Description)
	a.True(*first.AutoDetectionEnabled)
	a.Equal(agentregistrytypes.AutoDetectionScopeAccount, first.AutoDetectionScope)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	second := resources[1].(*AgentRegistryRegistry)
	a.Equal("reg-2", *second.ID)
	a.Equal(agentregistrytypes.RegistryStatusDeleting, second.Status)
	a.False(*second.AutoDetectionEnabled)
	a.Empty(second.AutoDetectionScope)
	// A deleting registry must stay tracked until it is gone, so the type has no Filter.
	_, filters := resources[1].(resource.Filter)
	a.False(filters)
	a.Empty(second.Tags)
}

func Test_Mock_AgentRegistryRegistry_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	lister := &AgentRegistryRegistryLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), agentRegistryUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AgentRegistryRegistry_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	mockSvc.EXPECT().
		ListRegistries(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&agentregistrycontrol.ListRegistriesOutput{
			Registries: []agentregistrytypes.RegistrySummary{
				{RegistryId: ptr.String("reg-1"), RegistryArn: ptr.String(testARRegistryARN1)},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testAgentRegistryAccessDenied("ListTagsForResource"))

	lister := &AgentRegistryRegistryLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	reg := resources[0].(*AgentRegistryRegistry)
	a.Equal("reg-1", *reg.ID)
	a.Nil(reg.Tags)
}

func Test_Mock_AgentRegistryRegistry_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	listErr := testAgentRegistryAccessDenied("ListRegistries")
	mockSvc.EXPECT().
		ListRegistries(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AgentRegistryRegistryLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_AgentRegistryRegistry_ListUnsupportedInRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	mockSvc.EXPECT().
		ListRegistries(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, testAgentRegistryErr("ListRegistries", &agentregistrytypes.ValidationException{
			Message: ptr.String("not supported"),
			Reason:  agentregistrytypes.ValidationExceptionReasonUnsupportedInRegion,
		}))

	lister := &AgentRegistryRegistryLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.True(errors.As(err, &skip))
}

func Test_Mock_AgentRegistryRegistry_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	reg := &AgentRegistryRegistry{
		ID:                   ptr.String("reg-1"),
		Name:                 ptr.String("registry-1"),
		ARN:                  ptr.String(testARRegistryARN1),
		Status:               agentregistrytypes.RegistryStatusReady,
		Description:          ptr.String("first"),
		AutoDetectionEnabled: ptr.Bool(false),
		AutoDetectionScope:   agentregistrytypes.AutoDetectionScopeOrganization,
		CreatedAt:            &created,
		UpdatedAt:            &created,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := reg.Properties()

	a.Equal("reg-1", props.Get("ID"))
	a.Equal("registry-1", props.Get("Name"))
	a.Equal(testARRegistryARN1, props.Get("ARN"))
	a.Equal("READY", props.Get("Status"))
	a.Equal("first", props.Get("Description"))
	a.Equal("false", props.Get("AutoDetectionEnabled"))
	a.Equal("ORGANIZATION", props.Get("AutoDetectionScope"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(created.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("reg-1", reg.String())

	a.Equal("", (&AgentRegistryRegistry{}).String())
}

func Test_Mock_AgentRegistryRegistry_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	mockSvc.EXPECT().
		DeleteRegistry(gomock.Any(), gomock.Eq(&agentregistrycontrol.DeleteRegistryInput{
			RegistryId: ptr.String("reg-1"),
		})).
		Return(&agentregistrycontrol.DeleteRegistryOutput{Status: agentregistrytypes.RegistryStatusDeleting}, nil)

	reg := &AgentRegistryRegistry{
		svc: mockSvc,
		ID:  ptr.String("reg-1"),
	}

	a.Nil(reg.Remove(context.TODO()))
	a.Equal(1, reg.attempts)
}

func Test_Mock_AgentRegistryRegistry_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	mockSvc.EXPECT().
		DeleteRegistry(gomock.Any(), gomock.Any()).
		Return(nil, testAgentRegistryNotFound("DeleteRegistry"))

	reg := &AgentRegistryRegistry{
		svc: mockSvc,
		ID:  ptr.String("reg-1"),
	}

	a.Nil(reg.Remove(context.TODO()))
	a.Equal(0, reg.attempts)
}

func Test_Mock_AgentRegistryRegistry_RemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	// An error that isn't about the registry's state is returned without looking the registry up.
	deleteErr := testAgentRegistryAccessDenied("DeleteRegistry")
	mockSvc.EXPECT().
		DeleteRegistry(gomock.Any(), gomock.Any()).
		Return(nil, deleteErr)

	reg := &AgentRegistryRegistry{
		svc: mockSvc,
		ID:  ptr.String("reg-1"),
	}

	err := reg.Remove(context.TODO())
	a.ErrorIs(err, deleteErr)
	a.ErrorIs(reg.removeErr, deleteErr)
	a.Equal(0, reg.attempts)
}

func Test_Mock_AgentRegistryRegistry_RemoveRejected(t *testing.T) {
	getErr := testAgentRegistryErr("GetRegistry", &agentregistrytypes.ThrottlingException{Message: ptr.String("slow down")})

	cases := []struct {
		name         string
		status       agentregistrytypes.RegistryStatus
		getErr       error
		wantNil      bool
		wantHold     bool
		wantAttempts int
	}{
		{name: "gone", getErr: testAgentRegistryNotFound("GetRegistry"), wantNil: true},
		{name: "get error", getErr: getErr},
		{name: "creating", status: agentregistrytypes.RegistryStatusCreating, wantHold: true},
		{name: "updating", status: agentregistrytypes.RegistryStatusUpdating, wantHold: true},
		{name: "deleting", status: agentregistrytypes.RegistryStatusDeleting, wantNil: true, wantAttempts: 1},
		// A registry with auto-detection on or with records is a plain error, never a hold.
		{name: "ready", status: agentregistrytypes.RegistryStatusReady},
		{name: "delete failed", status: agentregistrytypes.RegistryStatusDeleteFailed},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			deleteErr := testAgentRegistryConflict("DeleteRegistry")
			var getOut *agentregistrycontrol.GetRegistryOutput
			if c.getErr == nil {
				getOut = &agentregistrycontrol.GetRegistryOutput{Status: c.status}
			}

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteRegistry(gomock.Any(), gomock.Any()).
					Return(nil, deleteErr),
				mockSvc.EXPECT().
					GetRegistry(gomock.Any(), gomock.Eq(&agentregistrycontrol.GetRegistryInput{
						RegistryId: ptr.String("reg-1"),
					})).
					Return(getOut, c.getErr),
			)

			reg := &AgentRegistryRegistry{
				svc: mockSvc,
				ID:  ptr.String("reg-1"),
			}

			err := reg.Remove(context.TODO())
			a.Equal(c.wantAttempts, reg.attempts)

			var hold liberrors.ErrHoldResource
			switch {
			case c.wantNil:
				a.Nil(err)
			case c.wantHold:
				a.True(errors.As(err, &hold))
				a.Nil(reg.removeErr)
			default:
				// The delete's own error is what reaches the report.
				a.ErrorIs(err, deleteErr)
				a.False(errors.As(err, &hold))
			}
		})
	}
}

// A registry that stays busy can only hold so often, because a hold never times out.
func Test_Mock_AgentRegistryRegistry_RemoveHoldCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	mockSvc.EXPECT().
		DeleteRegistry(gomock.Any(), gomock.Any()).
		Return(nil, testAgentRegistryConflict("DeleteRegistry")).
		Times(agentRegistryMaxChecks + 1)
	mockSvc.EXPECT().
		GetRegistry(gomock.Any(), gomock.Any()).
		Return(&agentregistrycontrol.GetRegistryOutput{Status: agentregistrytypes.RegistryStatusUpdating}, nil).
		Times(agentRegistryMaxChecks + 1)

	reg := &AgentRegistryRegistry{
		svc: mockSvc,
		ID:  ptr.String("reg-1"),
	}

	var hold liberrors.ErrHoldResource
	for range agentRegistryMaxChecks {
		a.True(errors.As(reg.Remove(context.TODO()), &hold))
	}

	err := reg.Remove(context.TODO())
	a.Error(err)
	a.False(errors.As(err, &hold))
	a.ErrorContains(err, "status is UPDATING")
}

func Test_Mock_AgentRegistryRegistry_HandleWait(t *testing.T) {
	getErr := testAgentRegistryErr("GetRegistry", &agentregistrytypes.ThrottlingException{Message: ptr.String("slow down")})

	cases := []struct {
		name     string
		status   agentregistrytypes.RegistryStatus
		reason   *string
		getErr   error
		wantNil  bool
		wantWait bool
		wantMsg  string
	}{
		{name: "gone", getErr: testAgentRegistryNotFound("GetRegistry"), wantNil: true},
		{name: "get error", getErr: getErr, wantMsg: "slow down"},
		{name: "deleting", status: agentregistrytypes.RegistryStatusDeleting, wantWait: true},
		{
			name:    "delete failed",
			status:  agentregistrytypes.RegistryStatusDeleteFailed,
			reason:  ptr.String("access denied deleting workload identity"),
			wantMsg: "registry deletion failed, status is DELETE_FAILED (access denied deleting workload identity)",
		},
		{name: "ready", status: agentregistrytypes.RegistryStatusReady, wantMsg: "registry is not being deleted, status is READY"},
		{name: "updating", status: agentregistrytypes.RegistryStatusUpdating, wantMsg: "status is UPDATING"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			var getOut *agentregistrycontrol.GetRegistryOutput
			if c.getErr == nil {
				getOut = &agentregistrycontrol.GetRegistryOutput{Status: c.status, StatusReason: c.reason}
			}
			mockSvc.EXPECT().
				GetRegistry(gomock.Any(), gomock.Eq(&agentregistrycontrol.GetRegistryInput{
					RegistryId: ptr.String("reg-1"),
				})).
				Return(getOut, c.getErr)

			reg := &AgentRegistryRegistry{
				svc: mockSvc,
				ID:  ptr.String("reg-1"),
			}

			err := reg.HandleWait(context.TODO())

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
func Test_Mock_AgentRegistryRegistry_HandleWaitReportsRemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	deleteErr := testAgentRegistryConflict("DeleteRegistry")
	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteRegistry(gomock.Any(), gomock.Any()).
			Return(nil, deleteErr),
		mockSvc.EXPECT().
			GetRegistry(gomock.Any(), gomock.Any()).
			Return(&agentregistrycontrol.GetRegistryOutput{Status: agentregistrytypes.RegistryStatusReady}, nil),
		mockSvc.EXPECT().
			GetRegistry(gomock.Any(), gomock.Any()).
			Return(&agentregistrycontrol.GetRegistryOutput{Status: agentregistrytypes.RegistryStatusReady}, nil),
	)

	reg := &AgentRegistryRegistry{
		svc: mockSvc,
		ID:  ptr.String("reg-1"),
	}

	a.ErrorIs(reg.Remove(context.TODO()), deleteErr)

	err := reg.HandleWait(context.TODO())
	a.ErrorIs(err, deleteErr)
	a.ErrorContains(err, "status is READY")
}

// A Failed item gets Remove and then HandleWait in the same libnuke pass. When that Remove holds because the
// registry is being updated, the item must stay held: libnuke doesn't count Failed as in progress, so the run
// could end while the update is still running. Once the registry is gone, the re-list finishes the item.
func Test_Mock_AgentRegistryRegistry_FailedItemKeepsHold(t *testing.T) {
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

			// The HandleWait after the hold makes no call.
			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteRegistry(gomock.Any(), gomock.Any()).
					Return(nil, testAgentRegistryConflict("DeleteRegistry")),
				mockSvc.EXPECT().
					GetRegistry(gomock.Any(), gomock.Any()).
					Return(&agentregistrycontrol.GetRegistryOutput{Status: agentregistrytypes.RegistryStatusUpdating}, nil),
			)

			reg := &AgentRegistryRegistry{
				svc: mockSvc,
				ID:  ptr.String("reg-1"),
			}
			reg.removeErr = errors.New("an earlier pass failed")

			item := &queue.Item{
				Resource: reg,
				State:    queue.ItemStateFailed,
				Type:     AgentRegistryRegistryResource,
				Owner:    "us-east-2",
			}

			var listed []resource.Resource
			if c.listed {
				listed = append(listed, &AgentRegistryRegistry{ID: ptr.String("reg-1")})
			}

			testAgentRegistryFailedPass(item, listed...)
			a.Equal(c.want, item.GetState())
		})
	}
}

// The checks of one delete are capped, and only a new accepted delete starts another round.
func Test_Mock_AgentRegistryRegistry_HandleWaitCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	mockSvc.EXPECT().
		DeleteRegistry(gomock.Any(), gomock.Any()).
		Return(&agentregistrycontrol.DeleteRegistryOutput{}, nil)
	mockSvc.EXPECT().
		GetRegistry(gomock.Any(), gomock.Any()).
		Return(&agentregistrycontrol.GetRegistryOutput{Status: agentregistrytypes.RegistryStatusDeleting}, nil).
		AnyTimes()

	reg := &AgentRegistryRegistry{
		svc: mockSvc,
		ID:  ptr.String("reg-1"),
	}

	a.Nil(reg.Remove(context.TODO()))

	var wait liberrors.ErrWaitResource
	for range agentRegistryMaxChecks {
		a.True(errors.As(reg.HandleWait(context.TODO()), &wait))
	}

	err := reg.HandleWait(context.TODO())
	a.False(errors.As(err, &wait))
	a.ErrorContains(err, fmt.Sprintf("registry deletion did not finish after %d checks", agentRegistryMaxChecks))

	// Still capped until a new delete is accepted.
	a.False(errors.As(reg.HandleWait(context.TODO()), &wait))
}

// Each pass of a Failed item is Remove then HandleWait. Once every attempt is used, Remove starts no more
// deletes and both return the same plain error, so the item stays Failed and the run can end.
func Test_Mock_AgentRegistryRegistry_RemoveAttemptsCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

	deleteFailed := &agentregistrycontrol.GetRegistryOutput{Status: agentregistrytypes.RegistryStatusDeleteFailed}

	reg := &AgentRegistryRegistry{
		svc: mockSvc,
		ID:  ptr.String("reg-1"),
	}

	var hold liberrors.ErrHoldResource
	var wait liberrors.ErrWaitResource

	for range agentRegistryMaxAttempts {
		gomock.InOrder(
			mockSvc.EXPECT().
				DeleteRegistry(gomock.Any(), gomock.Any()).
				Return(&agentregistrycontrol.DeleteRegistryOutput{}, nil),
			mockSvc.EXPECT().
				GetRegistry(gomock.Any(), gomock.Any()).
				Return(deleteFailed, nil),
		)

		a.NoError(reg.Remove(context.TODO()))

		err := reg.HandleWait(context.TODO())
		a.Error(err)
		a.False(errors.As(err, &wait))
	}

	// No further delete is started: DeleteRegistry has no expectation left.
	mockSvc.EXPECT().
		GetRegistry(gomock.Any(), gomock.Any()).
		Return(deleteFailed, nil)

	capMsg := fmt.Sprintf("registry deletion did not complete after %d attempts", agentRegistryMaxAttempts)

	capErr := reg.Remove(context.TODO())
	a.EqualError(capErr, capMsg)
	a.False(errors.As(capErr, &hold))

	err := reg.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.ErrorContains(err, "DELETE_FAILED")
	a.False(errors.As(err, &wait))
}

// Test_Mock_AgentRegistryRegistry_StatusMatrix pins, for every status, whether Remove holds after a refused
// delete and whether HandleWait waits. Waiting or holding on a status that never changes on its own would
// stall a run, so a status a newer SDK adds falls back to a plain error. Remove and HandleWait run in the
// same pass, as they do for a Failed item, so after a hold HandleWait returns nil to keep the item held.
func Test_Mock_AgentRegistryRegistry_StatusMatrix(t *testing.T) {
	holds := map[agentregistrytypes.RegistryStatus]bool{
		agentregistrytypes.RegistryStatusCreating: true,
		agentregistrytypes.RegistryStatusUpdating: true,
	}
	waits := map[agentregistrytypes.RegistryStatus]bool{
		agentregistrytypes.RegistryStatusDeleting: true,
	}

	statuses := append(agentregistrytypes.RegistryStatus("").Values(), "SOME_NEW_STATUS")
	for _, status := range statuses {
		t.Run(string(status), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_agentregistrycontrol.NewMockAgentRegistryAPI(ctrl)

			// After a hold, HandleWait doesn't read the registry again.
			gets := 2
			if holds[status] {
				gets = 1
			}

			mockSvc.EXPECT().
				DeleteRegistry(gomock.Any(), gomock.Any()).
				Return(nil, testAgentRegistryConflict("DeleteRegistry"))
			mockSvc.EXPECT().
				GetRegistry(gomock.Any(), gomock.Any()).
				Return(&agentregistrycontrol.GetRegistryOutput{Status: status}, nil).
				Times(gets)

			reg := &AgentRegistryRegistry{
				svc: mockSvc,
				ID:  ptr.String("reg-1"),
			}

			var hold liberrors.ErrHoldResource
			removeErr := reg.Remove(context.TODO())
			a.Equal(holds[status], errors.As(removeErr, &hold), "hold")

			waitErr := reg.HandleWait(context.TODO())
			if holds[status] {
				a.NoError(waitErr)
				return
			}

			var wait liberrors.ErrWaitResource
			a.Equal(waits[status], errors.As(waitErr, &wait), "wait")
			a.Error(waitErr)
		})
	}
}
