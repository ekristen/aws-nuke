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
	testAWSContextConnectionARN1 = "arn:aws:context:us-east-1:012345678901:connection/conn-1"
	testAWSContextConnectionARN2 = "arn:aws:context:us-east-1:012345678901:connection/conn-2"
)

func testAWSContextConnectionStatus(status awscontexttypes.ConnectionStatus) *awscontext.GetConnectionOutput {
	return &awscontext.GetConnectionOutput{
		Id:     ptr.String("conn-1"),
		Status: status,
	}
}

func Test_Mock_AWSContextConnection_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListConnections(gomock.Any(), gomock.Eq(&awscontext.ListConnectionsInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&awscontext.ListConnectionsOutput{
				Items: []awscontexttypes.ConnectionSummary{
					{
						Id:        ptr.String("conn-1"),
						Arn:       ptr.String(testAWSContextConnectionARN1),
						Name:      ptr.String("connection-1"),
						Type:      awscontexttypes.ConnectionTypeGlueDataCatalog,
						Status:    awscontexttypes.ConnectionStatusActive,
						CreatedAt: &created,
						UpdatedAt: &updated,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&awscontext.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAWSContextConnectionARN1),
			})).
			Return(&awscontext.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListConnections(gomock.Any(), gomock.Eq(&awscontext.ListConnectionsInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&awscontext.ListConnectionsOutput{
				Items: []awscontexttypes.ConnectionSummary{
					{
						Id:     ptr.String("conn-2"),
						Arn:    ptr.String(testAWSContextConnectionARN2),
						Type:   awscontexttypes.ConnectionTypeBedrockKnowledgeBase,
						Status: awscontexttypes.ConnectionStatusDeleting,
					},
					{
						// Only the ID is guaranteed. Without an ARN, no tags are looked up.
						Id: ptr.String("conn-3"),
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&awscontext.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAWSContextConnectionARN2),
			})).
			Return(&awscontext.ListTagsForResourceOutput{
				Tags: map[string]string{},
			}, nil),
	)

	lister := &AWSContextConnectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.Nil(err)
	a.Len(resources, 3)

	first := resources[0].(*AWSContextConnection)
	a.Equal("conn-1", *first.ID)
	a.Equal(testAWSContextConnectionARN1, *first.ARN)
	a.Equal("connection-1", *first.Name)
	a.Equal(awscontexttypes.ConnectionTypeGlueDataCatalog, first.Type)
	a.Equal(awscontexttypes.ConnectionStatusActive, first.Status)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	// A connection that is already being deleted is still listed and removed, so a stuck delete stays visible.
	second := resources[1].(*AWSContextConnection)
	a.Equal("conn-2", *second.ID)
	a.Equal(awscontexttypes.ConnectionStatusDeleting, second.Status)
	a.Empty(second.Tags)

	third := resources[2].(*AWSContextConnection)
	a.Equal("conn-3", *third.ID)
	a.Nil(third.Tags)
	a.Equal("conn-3", third.String())
}

func Test_Mock_AWSContextConnection_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	lister := &AWSContextConnectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AWSContextConnection_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		ListConnections(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&awscontext.ListConnectionsOutput{
			Items: []awscontexttypes.ConnectionSummary{
				{
					Id:  ptr.String("conn-1"),
					Arn: ptr.String(testAWSContextConnectionARN1),
				},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextNotFound("ListTagsForResource"))

	lister := &AWSContextConnectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.Nil(err)
	a.Len(resources, 1)

	connection := resources[0].(*AWSContextConnection)
	a.Equal("conn-1", *connection.ID)
	a.Nil(connection.Tags)
}

func Test_Mock_AWSContextConnection_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	listErr := testAWSContextThrottled("ListConnections")
	mockSvc.EXPECT().
		ListConnections(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AWSContextConnectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_AWSContextConnection_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)
	connection := &AWSContextConnection{
		ID:        ptr.String("conn-1"),
		ARN:       ptr.String(testAWSContextConnectionARN1),
		Name:      ptr.String("connection-1"),
		Type:      awscontexttypes.ConnectionTypeSnowflake,
		Status:    awscontexttypes.ConnectionStatusFailed,
		CreatedAt: &created,
		UpdatedAt: &updated,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := connection.Properties()

	a.Equal("conn-1", props.Get("ID"))
	a.Equal(testAWSContextConnectionARN1, props.Get("ARN"))
	a.Equal("connection-1", props.Get("Name"))
	a.Equal("SNOWFLAKE", props.Get("Type"))
	a.Equal("FAILED", props.Get("Status"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(updated.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("connection-1", connection.String())
	a.Equal("", (&AWSContextConnection{}).String())
}

func Test_Mock_AWSContextConnection_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	// The AWS Glue connection behind a third-party connection is deleted too.
	mockSvc.EXPECT().
		DeleteConnection(gomock.Any(), gomock.Eq(&awscontext.DeleteConnectionInput{
			ConnectionId: ptr.String("conn-1"),
			DeletionMode: awscontexttypes.DeletionModeDelete,
		})).
		Return(&awscontext.DeleteConnectionOutput{}, nil)

	connection := &AWSContextConnection{
		svc: mockSvc,
		ID:  ptr.String("conn-1"),
	}

	a.Nil(connection.Remove(context.TODO()))
	a.Equal(1, connection.deleteAttempts)
}

func Test_Mock_AWSContextConnection_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		DeleteConnection(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextNotFound("DeleteConnection"))

	connection := &AWSContextConnection{
		svc: mockSvc,
		ID:  ptr.String("conn-1"),
	}

	a.Nil(connection.Remove(context.TODO()))
	a.Equal(0, connection.deleteAttempts)
}

// A connection that an agent context still uses can't be deleted until that agent context is. That is a
// plain error, retried on every pass, never a hold, which would never time out.
func Test_Mock_AWSContextConnection_RemoveInUse(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	conflict := testAWSContextConflict("DeleteConnection", awscontexttypes.ResourceTypeAgentContext)
	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteConnection(gomock.Any(), gomock.Any()).
			Return(nil, conflict),
		mockSvc.EXPECT().
			GetConnection(gomock.Any(), gomock.Eq(&awscontext.GetConnectionInput{
				ConnectionId: ptr.String("conn-1"),
			})).
			Return(testAWSContextConnectionStatus(awscontexttypes.ConnectionStatusActive), nil),
	)

	connection := &AWSContextConnection{
		svc: mockSvc,
		ID:  ptr.String("conn-1"),
	}

	err := connection.Remove(context.TODO())
	a.ErrorIs(err, conflict)
	a.Equal(0, connection.deleteAttempts)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))

	// In the same pass, HandleWait keeps the conflict as the item's reason.
	err = connection.HandleWait(context.TODO())
	a.ErrorIs(err, conflict)
	a.ErrorContains(err, "status is ACTIVE")

	var wait liberrors.ErrWaitResource
	a.False(errors.As(err, &wait))
}

// Test_Mock_AWSContextConnection_HandleWaitStatus pins, for every status, whether HandleWait waits after an
// accepted delete.
func Test_Mock_AWSContextConnection_HandleWaitStatus(t *testing.T) {
	transitions := map[awscontexttypes.ConnectionStatus]bool{
		awscontexttypes.ConnectionStatusDeleting: true,
		awscontexttypes.ConnectionStatusCreating: true,
		awscontexttypes.ConnectionStatusUpdating: true,
	}

	statuses := append(awscontexttypes.ConnectionStatus("").Values(), "UNKNOWN")

	for _, status := range statuses {
		t.Run(string(status), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteConnection(gomock.Any(), gomock.Any()).
					Return(&awscontext.DeleteConnectionOutput{}, nil),
				mockSvc.EXPECT().
					GetConnection(gomock.Any(), gomock.Any()).
					Return(testAWSContextConnectionStatus(status), nil),
			)

			connection := &AWSContextConnection{
				svc: mockSvc,
				ID:  ptr.String("conn-1"),
			}

			a.NoError(connection.Remove(context.TODO()))

			err := connection.HandleWait(context.TODO())

			var wait liberrors.ErrWaitResource
			if transitions[status] {
				a.True(errors.As(err, &wait))
				return
			}

			a.ErrorContains(err, "connection is not being deleted, status is "+string(status))
			a.False(errors.As(err, &wait))
		})
	}
}

func Test_Mock_AWSContextConnection_HandleWait(t *testing.T) {
	getErr := testAWSContextThrottled("GetConnection")

	cases := []struct {
		name    string
		getErr  error
		wantNil bool
	}{
		{
			name:    "gone",
			getErr:  testAWSContextNotFound("GetConnection"),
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
				GetConnection(gomock.Any(), gomock.Any()).
				Return(nil, c.getErr)

			connection := &AWSContextConnection{
				svc: mockSvc,
				ID:  ptr.String("conn-1"),
			}

			err := connection.HandleWait(context.TODO())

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

// A connection that stays DELETING is checked at most awsContextMaxWaitChecks times, then its delete is
// started again, as AWS Context documents, at most awsContextMaxDeleteAttempts times in all. After that,
// Remove and HandleWait return the same plain error, so the item stays failed and the run can end.
func Test_Mock_AWSContextConnection_WaitCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		GetConnection(gomock.Any(), gomock.Any()).
		Return(testAWSContextConnectionStatus(awscontexttypes.ConnectionStatusDeleting), nil).
		AnyTimes()

	connection := &AWSContextConnection{
		svc: mockSvc,
		ID:  ptr.String("conn-1"),
	}

	var hold liberrors.ErrHoldResource
	var wait liberrors.ErrWaitResource

	for range awsContextMaxDeleteAttempts {
		mockSvc.EXPECT().
			DeleteConnection(gomock.Any(), gomock.Any()).
			Return(&awscontext.DeleteConnectionOutput{}, nil)

		a.NoError(connection.Remove(context.TODO()))

		for range awsContextMaxWaitChecks {
			a.True(errors.As(connection.HandleWait(context.TODO()), &wait))
		}

		err := connection.HandleWait(context.TODO())
		a.ErrorContains(err, fmt.Sprintf("connection is still changing after %d checks, status is DELETING",
			awsContextMaxWaitChecks))
		a.False(errors.As(err, &wait))
	}

	// No further delete is started: DeleteConnection has no expectation left.
	capMsg := fmt.Sprintf("did not complete after %d attempts", awsContextMaxDeleteAttempts)

	capErr := connection.Remove(context.TODO())
	a.ErrorContains(capErr, capMsg)
	a.False(errors.As(capErr, &hold))

	err := connection.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.ErrorContains(err, "status is DELETING")
	a.False(errors.As(err, &wait))
}

// A connection that AWS Context no longer returns but that libnuke still lists is only waited for so long.
func Test_Mock_AWSContextConnection_ListedCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		DeleteConnection(gomock.Any(), gomock.Any()).
		Return(&awscontext.DeleteConnectionOutput{}, nil)
	mockSvc.EXPECT().
		GetConnection(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextNotFound("GetConnection")).
		Times(awsContextMaxWaitChecks + 1)

	connection := &AWSContextConnection{
		svc: mockSvc,
		ID:  ptr.String("conn-1"),
	}

	a.NoError(connection.Remove(context.TODO()))

	for range awsContextMaxWaitChecks {
		a.NoError(connection.HandleWait(context.TODO()))
	}

	a.ErrorContains(connection.HandleWait(context.TODO()), "connection is still listed")
}

// A connection can finish deleting after the last attempt's wait has run out. libnuke calls Remove and then
// HandleWait on the Failed item every pass, so once AWS Context no longer returns it, HandleWait must return nil
// for libnuke to list it again and finish the item, rather than keep reporting the cap. The checks while it was
// DELETING don't count toward that, but the checks while it is still listed do, so it can't wait forever.
func Test_Mock_AWSContextConnection_GoneAfterCap(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	const deletingPassesAfterCap = 5

	// Expectations with a call count are used up in the order they are added.
	mockSvc.EXPECT().
		DeleteConnection(gomock.Any(), gomock.Any()).
		Return(&awscontext.DeleteConnectionOutput{}, nil).
		Times(awsContextMaxDeleteAttempts)
	mockSvc.EXPECT().
		GetConnection(gomock.Any(), gomock.Any()).
		Return(testAWSContextConnectionStatus(awscontexttypes.ConnectionStatusDeleting), nil).
		Times(awsContextMaxDeleteAttempts*(awsContextMaxWaitChecks+1) + deletingPassesAfterCap)
	mockSvc.EXPECT().
		GetConnection(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextNotFound("GetConnection")).
		Times(awsContextMaxWaitChecks + 1)

	connection := &AWSContextConnection{
		svc: mockSvc,
		ID:  ptr.String("conn-1"),
	}

	var wait liberrors.ErrWaitResource

	for range awsContextMaxDeleteAttempts {
		a.NoError(connection.Remove(context.TODO()))

		for range awsContextMaxWaitChecks {
			a.True(errors.As(connection.HandleWait(context.TODO()), &wait))
		}

		a.ErrorContains(connection.HandleWait(context.TODO()), "connection is still changing")
	}

	capMsg := fmt.Sprintf("did not complete after %d attempts", awsContextMaxDeleteAttempts)

	// While it is still DELETING, both report the cap and no delete is started.
	for range deletingPassesAfterCap {
		a.ErrorContains(connection.Remove(context.TODO()), capMsg)
		a.ErrorContains(connection.HandleWait(context.TODO()), capMsg)
	}

	// Once it is gone, libnuke is let list it again, which finishes the item.
	for range awsContextMaxWaitChecks {
		a.ErrorContains(connection.Remove(context.TODO()), capMsg)
		a.NoError(connection.HandleWait(context.TODO()))
	}

	// One that is still listed after that keeps the cap as its reason.
	capErr := connection.Remove(context.TODO())
	a.ErrorContains(capErr, capMsg)

	err := connection.HandleWait(context.TODO())
	a.Equal(capErr, err)
	a.False(errors.As(err, &wait))
}
