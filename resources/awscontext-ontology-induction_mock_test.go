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
	testAWSContextInductionARN1 = "arn:aws:context:us-east-1:012345678901:ontology-induction/oi-1"
	testAWSContextInductionARN2 = "arn:aws:context:us-east-1:012345678901:ontology-induction/oi-2"
)

func Test_Mock_AWSContextOntologyInduction_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListOntologyInductions(gomock.Any(), gomock.Eq(&awscontext.ListOntologyInductionsInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&awscontext.ListOntologyInductionsOutput{
				Items: []awscontexttypes.OntologyInductionSummary{
					{
						Id:           ptr.String("oi-1"),
						Arn:          ptr.String(testAWSContextInductionARN1),
						Status:       awscontexttypes.OntologyInductionStatusInducing,
						OntologyName: ptr.String("ontology-name"),
						CreatedAt:    &created,
						UpdatedAt:    &updated,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&awscontext.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAWSContextInductionARN1),
			})).
			Return(&awscontext.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListOntologyInductions(gomock.Any(), gomock.Eq(&awscontext.ListOntologyInductionsInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&awscontext.ListOntologyInductionsOutput{
				Items: []awscontexttypes.OntologyInductionSummary{
					{
						Id:         ptr.String("oi-2"),
						Arn:        ptr.String(testAWSContextInductionARN2),
						Status:     awscontexttypes.OntologyInductionStatusDraft,
						OntologyId: ptr.String("ontology-2"),
						CreatedAt:  &created,
						UpdatedAt:  &updated,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&awscontext.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAWSContextInductionARN2),
			})).
			Return(&awscontext.ListTagsForResourceOutput{
				Tags: map[string]string{},
			}, nil),
	)

	lister := &AWSContextOntologyInductionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*AWSContextOntologyInduction)
	a.Equal("oi-1", *first.ID)
	a.Equal(testAWSContextInductionARN1, *first.ARN)
	a.Equal(awscontexttypes.OntologyInductionStatusInducing, first.Status)
	a.Equal("ontology-name", *first.OntologyName)
	a.Nil(first.OntologyID)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	second := resources[1].(*AWSContextOntologyInduction)
	a.Equal("oi-2", *second.ID)
	a.Equal(awscontexttypes.OntologyInductionStatusDraft, second.Status)
	a.Equal("ontology-2", *second.OntologyID)
	a.Empty(second.Tags)
}

func Test_Mock_AWSContextOntologyInduction_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	lister := &AWSContextOntologyInductionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AWSContextOntologyInduction_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		ListOntologyInductions(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&awscontext.ListOntologyInductionsOutput{
			Items: []awscontexttypes.OntologyInductionSummary{
				{
					Id:  ptr.String("oi-1"),
					Arn: ptr.String(testAWSContextInductionARN1),
				},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextThrottled("ListTagsForResource"))

	lister := &AWSContextOntologyInductionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.Nil(err)
	a.Len(resources, 1)

	induction := resources[0].(*AWSContextOntologyInduction)
	a.Equal("oi-1", *induction.ID)
	a.Nil(induction.Tags)
}

func Test_Mock_AWSContextOntologyInduction_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	listErr := testAWSContextThrottled("ListOntologyInductions")
	mockSvc.EXPECT().
		ListOntologyInductions(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AWSContextOntologyInductionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_AWSContextOntologyInduction_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)
	induction := &AWSContextOntologyInduction{
		ID:           ptr.String("oi-1"),
		ARN:          ptr.String(testAWSContextInductionARN1),
		Status:       awscontexttypes.OntologyInductionStatusCancelled,
		OntologyName: ptr.String("ontology-name"),
		OntologyID:   ptr.String("ontology-1"),
		CreatedAt:    &created,
		UpdatedAt:    &updated,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := induction.Properties()

	a.Equal("oi-1", props.Get("ID"))
	a.Equal(testAWSContextInductionARN1, props.Get("ARN"))
	a.Equal(string(awscontexttypes.OntologyInductionStatusCancelled), props.Get("Status"))
	a.Equal("ontology-name", props.Get("OntologyName"))
	a.Equal("ontology-1", props.Get("OntologyID"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(updated.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))

	// The ID is the only name an induction has.
	a.Equal("oi-1", induction.String())
	a.Equal("", (&AWSContextOntologyInduction{}).String())
}

// A finished induction is deleted without a cancel.
func Test_Mock_AWSContextOntologyInduction_Remove(t *testing.T) {
	statuses := []awscontexttypes.OntologyInductionStatus{
		awscontexttypes.OntologyInductionStatusDraft,
		awscontexttypes.OntologyInductionStatusFailed,
		awscontexttypes.OntologyInductionStatusCancelled,
	}

	for _, status := range statuses {
		t.Run(string(status), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

			mockSvc.EXPECT().
				DeleteOntologyInduction(gomock.Any(), gomock.Eq(&awscontext.DeleteOntologyInductionInput{
					OntologyInductionId: ptr.String("oi-1"),
				})).
				Return(&awscontext.DeleteOntologyInductionOutput{}, nil)

			induction := &AWSContextOntologyInduction{
				svc:    mockSvc,
				ID:     ptr.String("oi-1"),
				Status: status,
			}

			a.Nil(induction.Remove(context.TODO()))
			a.Equal(1, induction.deleteAttempts)
			a.Nil(induction.HandleWait(context.TODO()))
		})
	}
}

// A running induction is canceled, then deleted. The cancel is only sent once per run.
func Test_Mock_AWSContextOntologyInduction_RemoveInducing(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	deleteErr := testAWSContextThrottled("DeleteOntologyInduction")
	gomock.InOrder(
		mockSvc.EXPECT().
			CancelOntologyInduction(gomock.Any(), gomock.Eq(&awscontext.CancelOntologyInductionInput{
				OntologyInductionId: ptr.String("oi-1"),
			})).
			Return(&awscontext.CancelOntologyInductionOutput{}, nil),
		mockSvc.EXPECT().
			DeleteOntologyInduction(gomock.Any(), gomock.Any()).
			Return(nil, deleteErr),
		mockSvc.EXPECT().
			DeleteOntologyInduction(gomock.Any(), gomock.Any()).
			Return(&awscontext.DeleteOntologyInductionOutput{}, nil),
	)

	induction := &AWSContextOntologyInduction{
		svc:    mockSvc,
		ID:     ptr.String("oi-1"),
		Status: awscontexttypes.OntologyInductionStatusInducing,
	}

	a.ErrorIs(induction.Remove(context.TODO()), deleteErr)
	a.True(induction.canceled)
	a.Equal(deleteErr, induction.HandleWait(context.TODO()))

	a.Nil(induction.Remove(context.TODO()))
	a.Equal(1, induction.deleteAttempts)
}

// AWS Context rejects a cancel of an induction that has finished as DRAFT or FAILED with a conflict, so the
// induction is deleted as it is.
func Test_Mock_AWSContextOntologyInduction_RemoveCancelConflict(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			CancelOntologyInduction(gomock.Any(), gomock.Any()).
			Return(nil, testAWSContextConflict("CancelOntologyInduction", awscontexttypes.ResourceTypeOntologyInduction)),
		mockSvc.EXPECT().
			DeleteOntologyInduction(gomock.Any(), gomock.Any()).
			Return(&awscontext.DeleteOntologyInductionOutput{}, nil),
	)

	induction := &AWSContextOntologyInduction{
		svc:    mockSvc,
		ID:     ptr.String("oi-1"),
		Status: awscontexttypes.OntologyInductionStatusInducing,
	}

	a.Nil(induction.Remove(context.TODO()))
	a.False(induction.canceled)
	a.Equal(1, induction.deleteAttempts)
}

func Test_Mock_AWSContextOntologyInduction_RemoveCancelNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	// The induction is gone, so no delete is sent.
	mockSvc.EXPECT().
		CancelOntologyInduction(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextNotFound("CancelOntologyInduction"))

	induction := &AWSContextOntologyInduction{
		svc:    mockSvc,
		ID:     ptr.String("oi-1"),
		Status: awscontexttypes.OntologyInductionStatusInducing,
	}

	a.Nil(induction.Remove(context.TODO()))
	a.Nil(induction.HandleWait(context.TODO()))
}

func Test_Mock_AWSContextOntologyInduction_RemoveCancelError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	// A failed cancel is returned without a delete, which would fail while the induction runs.
	cancelErr := testAWSContextThrottled("CancelOntologyInduction")
	mockSvc.EXPECT().
		CancelOntologyInduction(gomock.Any(), gomock.Any()).
		Return(nil, cancelErr)

	induction := &AWSContextOntologyInduction{
		svc:    mockSvc,
		ID:     ptr.String("oi-1"),
		Status: awscontexttypes.OntologyInductionStatusInducing,
	}

	err := induction.Remove(context.TODO())
	a.ErrorIs(err, cancelErr)
	a.False(induction.canceled)
	a.Equal(err, induction.HandleWait(context.TODO()))
}

func Test_Mock_AWSContextOntologyInduction_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	// For example, a DRAFT induction deleted together with its draft ontology.
	mockSvc.EXPECT().
		DeleteOntologyInduction(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextNotFound("DeleteOntologyInduction"))

	induction := &AWSContextOntologyInduction{
		svc:    mockSvc,
		ID:     ptr.String("oi-1"),
		Status: awscontexttypes.OntologyInductionStatusDraft,
	}

	a.Nil(induction.Remove(context.TODO()))
	a.Equal(0, induction.deleteAttempts)
	a.Nil(induction.HandleWait(context.TODO()))
}

// A DRAFT induction can't be deleted while its ontology is a draft; deleting the ontology deletes both. That
// conflict is a plain error, retried on every pass, never a hold.
func Test_Mock_AWSContextOntologyInduction_RemoveDraftConflict(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	conflict := testAWSContextConflict("DeleteOntologyInduction", awscontexttypes.ResourceTypeOntologyInduction)
	mockSvc.EXPECT().
		DeleteOntologyInduction(gomock.Any(), gomock.Any()).
		Return(nil, conflict)

	induction := &AWSContextOntologyInduction{
		svc:    mockSvc,
		ID:     ptr.String("oi-1"),
		Status: awscontexttypes.OntologyInductionStatusDraft,
	}

	err := induction.Remove(context.TODO())
	a.ErrorIs(err, conflict)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
	a.Equal(err, induction.HandleWait(context.TODO()))
}

// After an accepted cancel, a conflicting delete means the induction is still stopping, so Remove holds, up
// to awsContextMaxWaitChecks times. HandleWait must leave a held item on hold, so it returns nil.
func Test_Mock_AWSContextOntologyInduction_RemoveStopping(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	conflict := testAWSContextConflict("DeleteOntologyInduction", awscontexttypes.ResourceTypeOntologyInduction)
	mockSvc.EXPECT().
		CancelOntologyInduction(gomock.Any(), gomock.Any()).
		Return(&awscontext.CancelOntologyInductionOutput{}, nil)
	mockSvc.EXPECT().
		DeleteOntologyInduction(gomock.Any(), gomock.Any()).
		Return(nil, conflict).
		Times(awsContextMaxWaitChecks + 1)

	induction := &AWSContextOntologyInduction{
		svc:    mockSvc,
		ID:     ptr.String("oi-1"),
		Status: awscontexttypes.OntologyInductionStatusInducing,
	}

	var hold liberrors.ErrHoldResource
	for range awsContextMaxWaitChecks {
		a.True(errors.As(induction.Remove(context.TODO()), &hold))
		a.Nil(induction.HandleWait(context.TODO()))
	}

	a.Equal(0, induction.waitChecks)

	err := induction.Remove(context.TODO())
	a.ErrorIs(err, conflict)
	a.ErrorContains(err, fmt.Sprintf("still conflicts after %d holds", awsContextMaxWaitChecks))
	a.False(errors.As(err, &hold))
	a.Equal(err, induction.HandleWait(context.TODO()))
}

// An induction that is still listed after its delete was accepted is checked at most awsContextMaxWaitChecks
// times per delete, and at most awsContextMaxDeleteAttempts deletes are started. After that, Remove and
// HandleWait return the same plain error, so the item stays failed and the run can end.
func Test_Mock_AWSContextOntologyInduction_WaitCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		DeleteOntologyInduction(gomock.Any(), gomock.Any()).
		Return(&awscontext.DeleteOntologyInductionOutput{}, nil).
		Times(awsContextMaxDeleteAttempts)

	induction := &AWSContextOntologyInduction{
		svc:    mockSvc,
		ID:     ptr.String("oi-1"),
		Status: awscontexttypes.OntologyInductionStatusFailed,
	}

	var hold liberrors.ErrHoldResource
	var wait liberrors.ErrWaitResource

	for range awsContextMaxDeleteAttempts {
		a.NoError(induction.Remove(context.TODO()))

		for range awsContextMaxWaitChecks {
			a.NoError(induction.HandleWait(context.TODO()))
		}

		err := induction.HandleWait(context.TODO())
		a.ErrorContains(err, "ontology induction is still listed")
		a.False(errors.As(err, &wait))
	}

	// No further delete is started: DeleteOntologyInduction has no expectation left.
	capErr := induction.Remove(context.TODO())
	a.ErrorContains(capErr, fmt.Sprintf("did not complete after %d attempts", awsContextMaxDeleteAttempts))
	a.False(errors.As(capErr, &hold))
	a.Equal(capErr, induction.HandleWait(context.TODO()))
}
