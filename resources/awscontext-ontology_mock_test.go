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
	testAWSContextOntologyARN1 = "arn:aws:context:us-east-1:012345678901:ontology/ontology-1"
	testAWSContextOntologyARN2 = "arn:aws:context:us-east-1:012345678901:ontology/ontology-2"
)

func Test_Mock_AWSContextOntology_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)
	published := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := published.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListOntologies(gomock.Any(), gomock.Eq(&awscontext.ListOntologiesInput{
				MaxResults: ptr.Int32(100),
			}), gomock.Any()).
			Return(&awscontext.ListOntologiesOutput{
				Items: []awscontexttypes.OntologySummary{
					{
						Id:          ptr.String("ontology-1"),
						Arn:         ptr.String(testAWSContextOntologyARN1),
						Name:        ptr.String("ontology-name"),
						Description: ptr.String("description"),
						Status:      awscontexttypes.OntologyStatusPublished,
						PublishedAt: &published,
						UpdatedAt:   &updated,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&awscontext.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAWSContextOntologyARN1),
			})).
			Return(&awscontext.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListOntologies(gomock.Any(), gomock.Eq(&awscontext.ListOntologiesInput{
				MaxResults: ptr.Int32(100),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&awscontext.ListOntologiesOutput{
				Items: []awscontexttypes.OntologySummary{
					{
						Id:                  ptr.String("ontology-2"),
						Arn:                 ptr.String(testAWSContextOntologyARN2),
						Status:              awscontexttypes.OntologyStatusDraft,
						OntologyInductionId: ptr.String("oi-1"),
						UpdatedAt:           &updated,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&awscontext.ListTagsForResourceInput{
				ResourceArn: ptr.String(testAWSContextOntologyARN2),
			})).
			Return(&awscontext.ListTagsForResourceOutput{
				Tags: map[string]string{},
			}, nil),
	)

	lister := &AWSContextOntologyLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*AWSContextOntology)
	a.Equal("ontology-1", *first.ID)
	a.Equal(testAWSContextOntologyARN1, *first.ARN)
	a.Equal("ontology-name", *first.Name)
	a.Equal("description", *first.Description)
	a.Equal(awscontexttypes.OntologyStatusPublished, first.Status)
	a.Nil(first.OntologyInductionID)
	a.Equal(published, *first.PublishedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal(map[string]string{"env": "test"}, first.Tags)

	second := resources[1].(*AWSContextOntology)
	a.Equal("ontology-2", *second.ID)
	a.Equal(awscontexttypes.OntologyStatusDraft, second.Status)
	a.Equal("oi-1", *second.OntologyInductionID)
	a.Nil(second.PublishedAt)
	a.Empty(second.Tags)
	a.Equal("ontology-2", second.String())
}

func Test_Mock_AWSContextOntology_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	lister := &AWSContextOntologyLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AWSContextOntology_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		ListOntologies(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&awscontext.ListOntologiesOutput{
			Items: []awscontexttypes.OntologySummary{
				{
					Id:  ptr.String("ontology-1"),
					Arn: ptr.String(testAWSContextOntologyARN1),
				},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextThrottled("ListTagsForResource"))

	lister := &AWSContextOntologyLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.Nil(err)
	a.Len(resources, 1)

	ontology := resources[0].(*AWSContextOntology)
	a.Equal("ontology-1", *ontology.ID)
	a.Nil(ontology.Tags)
}

func Test_Mock_AWSContextOntology_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	listErr := testAWSContextError("ListOntologies", &awscontexttypes.InternalServerException{Message: ptr.String("internal")})
	mockSvc.EXPECT().
		ListOntologies(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, listErr)

	lister := &AWSContextOntologyLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), awsContextTestOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)

	var skip liberrors.ErrSkipRequest
	a.False(errors.As(err, &skip))
}

func Test_Mock_AWSContextOntology_Properties(t *testing.T) {
	a := assert.New(t)

	published := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := published.Add(time.Hour)
	ontology := &AWSContextOntology{
		ID:                  ptr.String("ontology-1"),
		ARN:                 ptr.String(testAWSContextOntologyARN1),
		Name:                ptr.String("ontology-name"),
		Description:         ptr.String("description"),
		Status:              awscontexttypes.OntologyStatusPublished,
		OntologyInductionID: ptr.String("oi-1"),
		PublishedAt:         &published,
		UpdatedAt:           &updated,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := ontology.Properties()

	a.Equal("ontology-1", props.Get("ID"))
	a.Equal(testAWSContextOntologyARN1, props.Get("ARN"))
	a.Equal("ontology-name", props.Get("Name"))
	a.Equal("description", props.Get("Description"))
	a.Equal("PUBLISHED", props.Get("Status"))
	a.Equal("oi-1", props.Get("OntologyInductionID"))
	a.Equal(published.Format(time.RFC3339), props.Get("PublishedAt"))
	a.Equal(updated.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("ontology-name", ontology.String())
	a.Equal("", (&AWSContextOntology{}).String())
}

func Test_Mock_AWSContextOntology_Filter(t *testing.T) {
	cases := []struct {
		name     string
		arn      *string
		status   awscontexttypes.OntologyStatus
		filtered bool
	}{
		{name: "published", arn: ptr.String(testAWSContextOntologyARN1), status: awscontexttypes.OntologyStatusPublished},
		{name: "draft", arn: ptr.String(testAWSContextOntologyARN1), status: awscontexttypes.OntologyStatusDraft},
		{name: "no arn"},
		{name: "unparsable arn", arn: ptr.String("ontology-1")},
		{
			name:     "aws managed",
			arn:      ptr.String("arn:aws:context:us-east-1::ontology/ontology-1"),
			status:   awscontexttypes.OntologyStatusPublished,
			filtered: true,
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ontology := &AWSContextOntology{
				ID:     ptr.String("ontology-1"),
				ARN:    c.arn,
				Status: c.status,
			}

			err := ontology.Filter()
			if c.filtered {
				assert.Error(t, err)
			} else {
				assert.NoError(t, err)
			}
		})
	}
}

func Test_Mock_AWSContextOntology_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		DeleteOntology(gomock.Any(), gomock.Eq(&awscontext.DeleteOntologyInput{
			OntologyId: ptr.String("ontology-1"),
		})).
		Return(&awscontext.DeleteOntologyOutput{}, nil)

	ontology := &AWSContextOntology{
		svc: mockSvc,
		ID:  ptr.String("ontology-1"),
	}

	a.Nil(ontology.Remove(context.TODO()))
	a.Equal(1, ontology.deleteAttempts)

	// The delete is synchronous: libnuke lists the ontologies again to finish the item.
	a.Nil(ontology.HandleWait(context.TODO()))
}

func Test_Mock_AWSContextOntology_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		DeleteOntology(gomock.Any(), gomock.Any()).
		Return(nil, testAWSContextNotFound("DeleteOntology"))

	ontology := &AWSContextOntology{
		svc: mockSvc,
		ID:  ptr.String("ontology-1"),
	}

	a.Nil(ontology.Remove(context.TODO()))
	a.Equal(0, ontology.deleteAttempts)
	a.Nil(ontology.HandleWait(context.TODO()))
}

// Errors that only end once something else changes, such as an agent context that still maps the ontology,
// are plain errors, retried on every pass, never holds, which would never time out. HandleWait reports the
// same error, so the item stays failed.
func Test_Mock_AWSContextOntology_RemoveError(t *testing.T) {
	cases := map[string]error{
		"mapped by agent context": testAWSContextConflict("DeleteOntology", awscontexttypes.ResourceTypeAgentContext),
		"conflict without type":   testAWSContextConflict("DeleteOntology", ""),
		"internal error": testAWSContextError("DeleteOntology",
			&awscontexttypes.InternalServerException{Message: ptr.String("internal")}),
		"access denied": testAWSContextError("DeleteOntology",
			&awscontexttypes.AccessDeniedException{Message: ptr.String("denied")}),
	}

	for name, deleteErr := range cases {
		t.Run(name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

			mockSvc.EXPECT().
				DeleteOntology(gomock.Any(), gomock.Any()).
				Return(nil, deleteErr)

			ontology := &AWSContextOntology{
				svc: mockSvc,
				ID:  ptr.String("ontology-1"),
			}

			err := ontology.Remove(context.TODO())
			a.ErrorIs(err, deleteErr)
			a.Equal(0, ontology.deleteAttempts)

			var hold liberrors.ErrHoldResource
			a.False(errors.As(err, &hold))

			a.Equal(err, ontology.HandleWait(context.TODO()))
		})
	}
}

// A conflict about the ontology itself is a recent change that clears within minutes, so Remove holds, up to
// awsContextMaxWaitChecks times. HandleWait must leave a held item on hold, so it returns nil.
func Test_Mock_AWSContextOntology_RemoveRecentChange(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	conflict := testAWSContextConflict("DeleteOntology", awscontexttypes.ResourceTypeOntology)
	mockSvc.EXPECT().
		DeleteOntology(gomock.Any(), gomock.Any()).
		Return(nil, conflict).
		Times(awsContextMaxWaitChecks + 1)

	ontology := &AWSContextOntology{
		svc: mockSvc,
		ID:  ptr.String("ontology-1"),
	}

	var hold liberrors.ErrHoldResource
	for range awsContextMaxWaitChecks {
		a.True(errors.As(ontology.Remove(context.TODO()), &hold))
		a.Nil(ontology.HandleWait(context.TODO()))
	}

	// Holding doesn't use up the checks after a delete.
	a.Equal(0, ontology.waitChecks)

	err := ontology.Remove(context.TODO())
	a.ErrorIs(err, conflict)
	a.ErrorContains(err, fmt.Sprintf("still conflicts after %d holds", awsContextMaxWaitChecks))
	a.False(errors.As(err, &hold))
	a.Equal(err, ontology.HandleWait(context.TODO()))
}

func Test_Mock_AWSContextOntology_RemoveRecentChangeCleared(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteOntology(gomock.Any(), gomock.Any()).
			Return(nil, testAWSContextConflict("DeleteOntology", awscontexttypes.ResourceTypeOntology)),
		mockSvc.EXPECT().
			DeleteOntology(gomock.Any(), gomock.Any()).
			Return(&awscontext.DeleteOntologyOutput{}, nil),
	)

	ontology := &AWSContextOntology{
		svc: mockSvc,
		ID:  ptr.String("ontology-1"),
	}

	var hold liberrors.ErrHoldResource
	a.True(errors.As(ontology.Remove(context.TODO()), &hold))
	a.NoError(ontology.Remove(context.TODO()))
	a.False(ontology.held)
	a.Nil(ontology.HandleWait(context.TODO()))
	a.Equal(1, ontology.waitChecks)
}

// An ontology that is still listed after its delete was accepted is checked at most awsContextMaxWaitChecks
// times per delete, and at most awsContextMaxDeleteAttempts deletes are started. After that, Remove and
// HandleWait return the same plain error, so the item stays failed and the run can end.
func Test_Mock_AWSContextOntology_WaitCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	mockSvc.EXPECT().
		DeleteOntology(gomock.Any(), gomock.Any()).
		Return(&awscontext.DeleteOntologyOutput{}, nil).
		Times(awsContextMaxDeleteAttempts)

	ontology := &AWSContextOntology{
		svc: mockSvc,
		ID:  ptr.String("ontology-1"),
	}

	var hold liberrors.ErrHoldResource
	var wait liberrors.ErrWaitResource

	for range awsContextMaxDeleteAttempts {
		a.NoError(ontology.Remove(context.TODO()))

		for range awsContextMaxWaitChecks {
			a.NoError(ontology.HandleWait(context.TODO()))
		}

		err := ontology.HandleWait(context.TODO())
		a.ErrorContains(err, "ontology is still listed")
		a.False(errors.As(err, &wait))
	}

	// No further delete is started: DeleteOntology has no expectation left.
	capErr := ontology.Remove(context.TODO())
	a.ErrorContains(capErr, fmt.Sprintf("did not complete after %d attempts", awsContextMaxDeleteAttempts))
	a.False(errors.As(capErr, &hold))
	a.Equal(capErr, ontology.HandleWait(context.TODO()))
}
