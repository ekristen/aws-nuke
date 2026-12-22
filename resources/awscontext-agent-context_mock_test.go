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

	awscontext "github.com/aws/aws-sdk-go-v2/service/context"
	awscontexttypes "github.com/aws/aws-sdk-go-v2/service/context/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_awscontext"
)

const (
	testAWSContextAgentContextARN1 = "arn:aws:context:us-east-1:012345678901:agent-context/context-1"
	testAWSContextAgentContextARN2 = "arn:aws:context:us-east-1:012345678901:agent-context/context-2"
)

func testAWSContextAgentContextStatus(status awscontexttypes.AgentContextStatus) *awscontext.GetAgentContextOutput {
	return &awscontext.GetAgentContextOutput{
		Id:     ptr.String("context-1"),
		Status: status,
	}
}

func Test_Mock_AWSContextAgentContext_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListAgentContexts(gomock.Any(), gomock.Eq(&awscontext.ListAgentContextsInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&awscontext.ListAgentContextsOutput{
				Items: []awscontexttypes.AgentContextSummary{
					{
						Id:          ptr.String("context-1"),
						Arn:         ptr.String(testAWSContextAgentContextARN1),
						Name:        ptr.String("default"),
						Description: ptr.String("first"),
						Status:      awscontexttypes.AgentContextStatusActive,
						CreatedAt:   &created,
						UpdatedAt:   &updated,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&awscontext.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAWSContextAgentContextARN1),
			})).
			Return(&awscontext.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		// A page can be empty and still have a next page.
		mockSvc.EXPECT().
			ListAgentContexts(gomock.Any(), gomock.Eq(&awscontext.ListAgentContextsInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&awscontext.ListAgentContextsOutput{
				Items:     []awscontexttypes.AgentContextSummary{},
				NextToken: ptr.String("page-3"),
			}, nil),
		mockSvc.EXPECT().
			ListAgentContexts(gomock.Any(), gomock.Eq(&awscontext.ListAgentContextsInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-3"),
			}), gomock.Any()).
			Return(&awscontext.ListAgentContextsOutput{
				Items: []awscontexttypes.AgentContextSummary{
					{
						// Only the ID and update time are guaranteed. Without an ARN, no tags are looked up.
						Id:        ptr.String("context-2"),
						UpdatedAt: &updated,
					},
				},
			}, nil),
	)

	lister := &AWSContextAgentContextLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*AWSContextAgentContext)
	a.Equal("context-1", *first.ID)
	a.Equal(testAWSContextAgentContextARN1, *first.ARN)
	a.Equal("default", *first.Name)
	a.Equal("first", *first.Description)
	a.Equal(awscontexttypes.AgentContextStatusActive, first.Status)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)
	a.Equal("default", first.String())

	second := resources[1].(*AWSContextAgentContext)
	a.Equal("context-2", *second.ID)
	a.Nil(second.ARN)
	a.Nil(second.Name)
	a.Nil(second.Tags)
	a.Equal("context-2", second.String())
}

func Test_Mock_AWSContextAgentContext_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	lister := &AWSContextAgentContextLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AWSContextAgentContext_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		ListAgentContexts(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&awscontext.ListAgentContextsOutput{
			Items: []awscontexttypes.AgentContextSummary{
				{
					Id:  ptr.String("context-1"),
					Arn: ptr.String(testAWSContextAgentContextARN1),
				},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextThrottled("ListTagsForResource"))

	lister := &AWSContextAgentContextLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.Nil(err)
	a.Len(resources, 1)

	agentContext := resources[0].(*AWSContextAgentContext)
	a.Equal("context-1", *agentContext.ID)
	a.Nil(agentContext.Tags)
}

func Test_Mock_AWSContextAgentContext_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	listErr := testAWSContextError("ListAgentContexts", &awscontexttypes.AccessDeniedException{Message: ptr.String("denied")})
	mockSvc.EXPECT().
		ListAgentContexts(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AWSContextAgentContextLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	// The error must stay visible rather than skip the region quietly.
	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_AWSContextAgentContext_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)
	agentContext := &AWSContextAgentContext{
		ID:          ptr.String("context-1"),
		ARN:         ptr.String(testAWSContextAgentContextARN1),
		Name:        ptr.String("context-name"),
		Description: ptr.String("description"),
		Status:      awscontexttypes.AgentContextStatusFailed,
		CreatedAt:   &created,
		UpdatedAt:   &updated,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := agentContext.Properties()

	a.Equal("context-1", props.Get("ID"))
	a.Equal(testAWSContextAgentContextARN1, props.Get("ARN"))
	a.Equal("context-name", props.Get("Name"))
	a.Equal("description", props.Get("Description"))
	a.Equal("FAILED", props.Get("Status"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(updated.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("context-name", agentContext.String())
}

func Test_Mock_AWSContextAgentContext_String(t *testing.T) {
	a := assert.New(t)

	a.Equal("context-1", (&AWSContextAgentContext{ID: ptr.String("context-1")}).String())
	a.Equal("", (&AWSContextAgentContext{}).String())
}

func Test_Mock_AWSContextAgentContext_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		DeleteAgentContext(gomock.Any(), gomock.Eq(&awscontext.DeleteAgentContextInput{
			AgentContextId: ptr.String("context-1"),
		})).
		Return(&awscontext.DeleteAgentContextOutput{}, nil)

	agentContext := &AWSContextAgentContext{
		svc: mockSvc,
		ID:  ptr.String("context-1"),
	}

	a.Nil(agentContext.Remove(context.TODO()))
	a.Equal(1, agentContext.deleteAttempts)
}

// AWS Context answers a delete of an agent context that is already being deleted with ResourceNotFoundException,
// so it counts as a started delete to wait for.
func Test_Mock_AWSContextAgentContext_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		DeleteAgentContext(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextNotFound("DeleteAgentContext"))

	agentContext := &AWSContextAgentContext{
		svc: mockSvc,
		ID:  ptr.String("context-1"),
	}

	a.Nil(agentContext.Remove(context.TODO()))
	a.Equal(1, agentContext.deleteAttempts)
	a.Nil(agentContext.removeErr)
}

func Test_Mock_AWSContextAgentContext_RemoveError(t *testing.T) {
	cases := map[string]error{
		"conflict":  testAWSContextConflict("DeleteAgentContext", awscontexttypes.ResourceTypeAgentContext),
		"throttled": testAWSContextThrottled("DeleteAgentContext"),
	}

	for name, deleteErr := range cases {
		t.Run(name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

			mockSvc.EXPECT().
				DeleteAgentContext(gomock.Any(), gomock.Any()).
				Return(nil, deleteErr)

			agentContext := &AWSContextAgentContext{
				svc: mockSvc,
				ID:  ptr.String("context-1"),
			}

			err := agentContext.Remove(context.TODO())
			a.ErrorIs(err, deleteErr)
			a.Equal(0, agentContext.deleteAttempts)

			// A conflict is a plain error, retried on the next pass, never a hold.
			var hold liberrors.ErrHoldResource
			a.False(errors.As(err, &hold))
		})
	}
}

// Test_Mock_AWSContextAgentContext_HandleWaitStatus pins, for every status, whether HandleWait waits after an
// accepted delete. Waiting on a status that never changes on its own would stall the run, because Remove is
// never called again for a waiting item.
func Test_Mock_AWSContextAgentContext_HandleWaitStatus(t *testing.T) {
	transitions := map[awscontexttypes.AgentContextStatus]bool{
		awscontexttypes.AgentContextStatusDeleting: true,
		awscontexttypes.AgentContextStatusCreating: true,
		awscontexttypes.AgentContextStatusUpdating: true,
	}

	// A status a newer SDK might add must fall back to a plain error, so the delete is retried.
	statuses := append(awscontexttypes.AgentContextStatus("").Values(), "UNKNOWN")

	for _, status := range statuses {
		t.Run(string(status), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteAgentContext(gomock.Any(), gomock.Any()).
					Return(&awscontext.DeleteAgentContextOutput{}, nil),
				mockSvc.EXPECT().
					GetAgentContext(gomock.Any(), gomock.Eq(&awscontext.GetAgentContextInput{
						AgentContextId: ptr.String("context-1"),
					})).
					Return(testAWSContextAgentContextStatus(status), nil),
			)

			agentContext := &AWSContextAgentContext{
				svc: mockSvc,
				ID:  ptr.String("context-1"),
			}

			a.NoError(agentContext.Remove(context.TODO()))

			err := agentContext.HandleWait(context.TODO())

			var wait liberrors.ErrWaitResource
			if transitions[status] {
				a.True(errors.As(err, &wait))
				return
			}

			a.ErrorContains(err, "agent context is not being deleted, status is "+string(status))
			a.False(errors.As(err, &wait))
		})
	}
}

func Test_Mock_AWSContextAgentContext_HandleWait(t *testing.T) {
	getErr := testAWSContextThrottled("GetAgentContext")

	cases := []struct {
		name    string
		getErr  error
		wantNil bool
	}{
		{
			name:    "gone",
			getErr:  testAWSContextNotFound("GetAgentContext"),
			wantNil: true,
		},
		{
			name:   "get error",
			getErr: getErr,
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

			mockSvc.EXPECT().
				GetAgentContext(gomock.Any(), gomock.Any()).
				Return(nil, c.getErr)

			agentContext := &AWSContextAgentContext{
				svc: mockSvc,
				ID:  ptr.String("context-1"),
			}

			err := agentContext.HandleWait(context.TODO())

			if c.wantNil {
				a.Nil(err)
				return
			}

			// The cause ends up as the item's reason, so it must be passed through.
			var wait liberrors.ErrWaitResource
			a.ErrorIs(err, getErr)
			a.False(errors.As(err, &wait))
		})
	}
}

// A Failed item gets Remove and then HandleWait in one libnuke pass, and HandleWait's error replaces the item's
// reason. When the delete itself failed, its error must reach the report, not just the status.
func Test_Mock_AWSContextAgentContext_HandleWaitReportsRemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	conflict := testAWSContextConflict("DeleteAgentContext", awscontexttypes.ResourceTypeAgentContext)
	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteAgentContext(gomock.Any(), gomock.Any()).
			Return(nil, conflict),
		mockSvc.EXPECT().
			GetAgentContext(gomock.Any(), gomock.Any()).
			Return(testAWSContextAgentContextStatus(awscontexttypes.AgentContextStatusActive), nil),
	)

	agentContext := &AWSContextAgentContext{
		svc: mockSvc,
		ID:  ptr.String("context-1"),
	}

	a.ErrorIs(agentContext.Remove(context.TODO()), conflict)

	err := agentContext.HandleWait(context.TODO())
	a.ErrorIs(err, conflict)
	a.ErrorContains(err, "status is ACTIVE")

	var wait liberrors.ErrWaitResource
	a.False(errors.As(err, &wait))
}

// An agent context that stays DELETING is checked at most awsContextMaxWaitChecks times after each delete,
// and at most awsContextMaxDeleteAttempts deletes are started. After that, Remove and HandleWait return the
// same plain error, so the item stays failed and the run can end.
func Test_Mock_AWSContextAgentContext_WaitCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	deleting := testAWSContextAgentContextStatus(awscontexttypes.AgentContextStatusDeleting)
	mockSvc.EXPECT().
		GetAgentContext(gomock.Any(), gomock.Any()).
		Return(deleting, nil).
		AnyTimes()

	agentContext := &AWSContextAgentContext{
		svc: mockSvc,
		ID:  ptr.String("context-1"),
	}

	var hold liberrors.ErrHoldResource
	var wait liberrors.ErrWaitResource

	for attempt := range awsContextMaxDeleteAttempts {
		// The first delete is accepted; while it is deleting, AWS Context answers later ones with not found.
		deleteCall := mockSvc.EXPECT().DeleteAgentContext(gomock.Any(), gomock.Any())
		if attempt == 0 {
			deleteCall.Return(&awscontext.DeleteAgentContextOutput{}, nil)
		} else {
			deleteCall.Return(nil, testAWSContextNotFound("DeleteAgentContext"))
		}

		a.NoError(agentContext.Remove(context.TODO()))

		for range awsContextMaxWaitChecks {
			a.True(errors.As(agentContext.HandleWait(context.TODO()), &wait))
		}

		err := agentContext.HandleWait(context.TODO())
		a.ErrorContains(err, fmt.Sprintf("agent context is still changing after %d checks, status is DELETING",
			awsContextMaxWaitChecks))
		a.False(errors.As(err, &wait))
	}

	// No further delete is started: DeleteAgentContext has no expectation left.
	capMsg := fmt.Sprintf("did not complete after %d attempts", awsContextMaxDeleteAttempts)

	capErr := agentContext.Remove(context.TODO())
	a.ErrorContains(capErr, capMsg)
	a.False(errors.As(capErr, &hold))

	// HandleWait's error becomes the item's reason, so it must carry the cap.
	err := agentContext.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.ErrorContains(err, "status is DELETING")
	a.False(errors.As(err, &wait))
}

// An agent context that AWS Context no longer returns but that libnuke still lists is only waited for so long.
func Test_Mock_AWSContextAgentContext_ListedCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		DeleteAgentContext(gomock.Any(), gomock.Any()).
		Return(&awscontext.DeleteAgentContextOutput{}, nil)
	mockSvc.EXPECT().
		GetAgentContext(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextNotFound("GetAgentContext")).
		Times(awsContextMaxWaitChecks + 1)

	agentContext := &AWSContextAgentContext{
		svc: mockSvc,
		ID:  ptr.String("context-1"),
	}

	a.NoError(agentContext.Remove(context.TODO()))

	for range awsContextMaxWaitChecks {
		a.NoError(agentContext.HandleWait(context.TODO()))
	}

	err := agentContext.HandleWait(context.TODO())
	a.ErrorContains(err, "agent context is still listed")

	var wait liberrors.ErrWaitResource
	a.False(errors.As(err, &wait))
}

// An agent context can finish deleting after the last attempt's wait has run out. libnuke calls Remove and then
// HandleWait on the Failed item every pass, so once AWS Context no longer returns it, HandleWait must return nil
// for libnuke to list it again and finish the item, rather than keep reporting the cap. The checks while it was
// DELETING don't count toward that, but the checks while it is still listed do, so it can't wait forever.
func Test_Mock_AWSContextAgentContext_GoneAfterCap(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	const deletingPassesAfterCap = 5

	// Expectations with a call count are used up in the order they are added.
	mockSvc.EXPECT().
		DeleteAgentContext(gomock.Any(), gomock.Any()).
		Return(&awscontext.DeleteAgentContextOutput{}, nil).
		Times(awsContextMaxDeleteAttempts)
	mockSvc.EXPECT().
		GetAgentContext(gomock.Any(), gomock.Any()).
		Return(testAWSContextAgentContextStatus(awscontexttypes.AgentContextStatusDeleting), nil).
		Times(awsContextMaxDeleteAttempts*(awsContextMaxWaitChecks+1) + deletingPassesAfterCap)
	mockSvc.EXPECT().
		GetAgentContext(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextNotFound("GetAgentContext")).
		Times(awsContextMaxWaitChecks + 1)

	agentContext := &AWSContextAgentContext{
		svc: mockSvc,
		ID:  ptr.String("context-1"),
	}

	var wait liberrors.ErrWaitResource

	for range awsContextMaxDeleteAttempts {
		a.NoError(agentContext.Remove(context.TODO()))

		for range awsContextMaxWaitChecks {
			a.True(errors.As(agentContext.HandleWait(context.TODO()), &wait))
		}

		a.ErrorContains(agentContext.HandleWait(context.TODO()), "agent context is still changing")
	}

	capMsg := fmt.Sprintf("did not complete after %d attempts", awsContextMaxDeleteAttempts)

	// While it is still DELETING, both report the cap and no delete is started.
	for range deletingPassesAfterCap {
		a.ErrorContains(agentContext.Remove(context.TODO()), capMsg)
		a.ErrorContains(agentContext.HandleWait(context.TODO()), capMsg)
	}

	// Once it is gone, libnuke is let list it again, which finishes the item.
	for range awsContextMaxWaitChecks {
		a.ErrorContains(agentContext.Remove(context.TODO()), capMsg)
		a.NoError(agentContext.HandleWait(context.TODO()))
	}

	// One that is still listed after that keeps the cap as its reason.
	capErr := agentContext.Remove(context.TODO())
	a.ErrorContains(capErr, capMsg)

	err := agentContext.HandleWait(context.TODO())
	a.Equal(capErr, err)
	a.False(errors.As(err, &wait))
}
