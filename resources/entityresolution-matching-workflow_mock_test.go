package resources

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/entityresolution"
	entityresolutiontypes "github.com/aws/aws-sdk-go-v2/service/entityresolution/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_entityresolution"
)

const (
	testERMatchingWorkflowARN1 = "arn:aws:entityresolution:us-east-2:012345678901:matchingworkflow/workflow-1"
	testERMatchingWorkflowARN2 = "arn:aws:entityresolution:us-east-2:012345678901:matchingworkflow/workflow-2"
)

func Test_Mock_EntityResolutionMatchingWorkflow_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	updated := created.Add(time.Hour)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListMatchingWorkflows(gomock.Any(), gomock.Eq(&entityresolution.ListMatchingWorkflowsInput{
				MaxResults: ptr.Int32(25),
			}), gomock.Any()).
			Return(&entityresolution.ListMatchingWorkflowsOutput{
				WorkflowSummaries: []entityresolutiontypes.MatchingWorkflowSummary{
					{
						WorkflowName:   ptr.String("workflow-1"),
						WorkflowArn:    ptr.String(testERMatchingWorkflowARN1),
						ResolutionType: entityresolutiontypes.ResolutionTypeRuleMatching,
						CreatedAt:      &created,
						UpdatedAt:      &updated,
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&entityresolution.ListTagsForResourceInput{
				ResourceArn: ptr.String(testERMatchingWorkflowARN1),
			})).
			Return(&entityresolution.ListTagsForResourceOutput{
				Tags: map[string]string{"env": "test"},
			}, nil),
		mockSvc.EXPECT().
			ListMatchingWorkflows(gomock.Any(), gomock.Eq(&entityresolution.ListMatchingWorkflowsInput{
				MaxResults: ptr.Int32(25),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&entityresolution.ListMatchingWorkflowsOutput{
				WorkflowSummaries: []entityresolutiontypes.MatchingWorkflowSummary{
					{
						WorkflowName:   ptr.String("workflow-2"),
						WorkflowArn:    ptr.String(testERMatchingWorkflowARN2),
						ResolutionType: entityresolutiontypes.ResolutionTypeMlMatching,
						CreatedAt:      &created,
						UpdatedAt:      &updated,
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&entityresolution.ListTagsForResourceInput{
				ResourceArn: ptr.String(testERMatchingWorkflowARN2),
			})).
			Return(&entityresolution.ListTagsForResourceOutput{
				Tags: map[string]string{},
			}, nil),
	)

	lister := &EntityResolutionMatchingWorkflowLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)

	first := resources[0].(*EntityResolutionMatchingWorkflow)
	a.Equal("workflow-1", *first.Name)
	a.Equal(testERMatchingWorkflowARN1, *first.ARN)
	a.Equal("RULE_MATCHING", first.ResolutionType)
	a.Equal(created, *first.CreatedAt)
	a.Equal(updated, *first.UpdatedAt)
	a.Equal("test", first.Tags["env"])

	second := resources[1].(*EntityResolutionMatchingWorkflow)
	a.Equal("workflow-2", *second.Name)
	a.Equal("ML_MATCHING", second.ResolutionType)
}

func Test_Mock_EntityResolutionMatchingWorkflow_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	lister := &EntityResolutionMatchingWorkflowLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), entityResolutionUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_EntityResolutionMatchingWorkflow_ListTagsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	mockSvc.EXPECT().
		ListMatchingWorkflows(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&entityresolution.ListMatchingWorkflowsOutput{
			WorkflowSummaries: []entityresolutiontypes.MatchingWorkflowSummary{
				{
					WorkflowName: ptr.String("workflow-1"),
					WorkflowArn:  ptr.String(testERMatchingWorkflowARN1),
				},
			},
		}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, &entityresolutiontypes.AccessDeniedException{Message: ptr.String("denied")})

	lister := &EntityResolutionMatchingWorkflowLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	workflow := resources[0].(*EntityResolutionMatchingWorkflow)
	a.Equal("workflow-1", *workflow.Name)
	a.Nil(workflow.Tags)
}

func Test_Mock_EntityResolutionMatchingWorkflow_ListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	mockSvc.EXPECT().
		ListMatchingWorkflows(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, &entityresolutiontypes.AccessDeniedException{Message: ptr.String("denied")})

	lister := &EntityResolutionMatchingWorkflowLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.NotNil(err)
	a.Nil(resources)
}

func Test_Mock_EntityResolutionMatchingWorkflow_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	workflow := &EntityResolutionMatchingWorkflow{
		Name:           ptr.String("workflow-1"),
		ARN:            ptr.String(testERMatchingWorkflowARN1),
		ResolutionType: string(entityresolutiontypes.ResolutionTypeProvider),
		CreatedAt:      &created,
		UpdatedAt:      &created,
		Tags: map[string]string{
			"Environment": "test",
		},
	}

	props := workflow.Properties()

	a.Equal("workflow-1", props.Get("Name"))
	a.Equal(testERMatchingWorkflowARN1, props.Get("ARN"))
	a.Equal("PROVIDER", props.Get("ResolutionType"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(created.Format(time.RFC3339), props.Get("UpdatedAt"))
	a.Equal("test", props.Get("tag:Environment"))
	a.Equal("workflow-1", workflow.String())
}

func Test_Mock_EntityResolutionMatchingWorkflow_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	mockSvc.EXPECT().
		DeleteMatchingWorkflow(gomock.Any(), gomock.Eq(&entityresolution.DeleteMatchingWorkflowInput{
			WorkflowName: ptr.String("workflow-1"),
		})).
		Return(&entityresolution.DeleteMatchingWorkflowOutput{}, nil)

	workflow := &EntityResolutionMatchingWorkflow{
		svc:  mockSvc,
		Name: ptr.String("workflow-1"),
	}

	a.Nil(workflow.Remove(context.TODO()))
}

func Test_Mock_EntityResolutionMatchingWorkflow_RemoveNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	mockSvc.EXPECT().
		DeleteMatchingWorkflow(gomock.Any(), gomock.Any()).
		Return(nil, &entityresolutiontypes.ResourceNotFoundException{Message: ptr.String("not found")})

	workflow := &EntityResolutionMatchingWorkflow{
		svc:  mockSvc,
		Name: ptr.String("workflow-1"),
	}

	a.Nil(workflow.Remove(context.TODO()))
}

func Test_Mock_EntityResolutionMatchingWorkflow_RemoveError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	// Only a conflict looks for jobs; any other error is returned without further calls.
	deleteErr := &entityresolutiontypes.ValidationException{Message: ptr.String("invalid")}
	mockSvc.EXPECT().
		DeleteMatchingWorkflow(gomock.Any(), gomock.Any()).
		Return(nil, deleteErr)

	workflow := &EntityResolutionMatchingWorkflow{
		svc:  mockSvc,
		Name: ptr.String("workflow-1"),
	}

	err := workflow.Remove(context.TODO())
	a.ErrorIs(err, deleteErr)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
}

func Test_Mock_EntityResolutionMatchingWorkflow_RemoveConflictActiveJob(t *testing.T) {
	for _, status := range []entityresolutiontypes.JobStatus{
		entityresolutiontypes.JobStatusQueued,
		entityresolutiontypes.JobStatusRunning,
	} {
		t.Run(string(status), func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteMatchingWorkflow(gomock.Any(), gomock.Any()).
					Return(nil, &entityresolutiontypes.ConflictException{Message: ptr.String("workflow is running")}),
				mockSvc.EXPECT().
					ListMatchingJobs(gomock.Any(), gomock.Eq(&entityresolution.ListMatchingJobsInput{
						WorkflowName: ptr.String("workflow-1"),
						MaxResults:   ptr.Int32(25),
					}), gomock.Any()).
					Return(&entityresolution.ListMatchingJobsOutput{
						Jobs: []entityresolutiontypes.JobSummary{
							{JobId: ptr.String("job-1"), Status: entityresolutiontypes.JobStatusSucceeded},
						},
						NextToken: ptr.String("page-2"),
					}, nil),
				mockSvc.EXPECT().
					ListMatchingJobs(gomock.Any(), gomock.Eq(&entityresolution.ListMatchingJobsInput{
						WorkflowName: ptr.String("workflow-1"),
						MaxResults:   ptr.Int32(25),
						NextToken:    ptr.String("page-2"),
					}), gomock.Any()).
					Return(&entityresolution.ListMatchingJobsOutput{
						Jobs: []entityresolutiontypes.JobSummary{
							{JobId: ptr.String("job-2"), Status: status},
						},
					}, nil),
			)

			workflow := &EntityResolutionMatchingWorkflow{
				svc:  mockSvc,
				Name: ptr.String("workflow-1"),
			}

			err := workflow.Remove(context.TODO())

			var hold liberrors.ErrHoldResource
			a.True(errors.As(err, &hold))
		})
	}
}

func Test_Mock_EntityResolutionMatchingWorkflow_RemoveConflictActiveJobFirstPage(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	// An active job on the first page is enough to hold, so the later pages are never fetched.
	gomock.InOrder(
		mockSvc.EXPECT().
			DeleteMatchingWorkflow(gomock.Any(), gomock.Any()).
			Return(nil, &entityresolutiontypes.ConflictException{Message: ptr.String("workflow is running")}),
		mockSvc.EXPECT().
			ListMatchingJobs(gomock.Any(), gomock.Eq(&entityresolution.ListMatchingJobsInput{
				WorkflowName: ptr.String("workflow-1"),
				MaxResults:   ptr.Int32(25),
			}), gomock.Any()).
			Return(&entityresolution.ListMatchingJobsOutput{
				Jobs: []entityresolutiontypes.JobSummary{
					{JobId: ptr.String("job-1"), Status: entityresolutiontypes.JobStatusRunning},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
	)

	workflow := &EntityResolutionMatchingWorkflow{
		svc:  mockSvc,
		Name: ptr.String("workflow-1"),
	}

	err := workflow.Remove(context.TODO())

	var hold liberrors.ErrHoldResource
	a.True(errors.As(err, &hold))
}

func Test_Mock_EntityResolutionMatchingWorkflow_RemoveConflictNoActiveJob(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	conflict := &entityresolutiontypes.ConflictException{Message: ptr.String("in use")}
	mockSvc.EXPECT().
		DeleteMatchingWorkflow(gomock.Any(), gomock.Any()).
		Return(nil, conflict)
	mockSvc.EXPECT().
		ListMatchingJobs(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&entityresolution.ListMatchingJobsOutput{
			Jobs: []entityresolutiontypes.JobSummary{
				{JobId: ptr.String("job-1"), Status: entityresolutiontypes.JobStatusSucceeded},
				{JobId: ptr.String("job-2"), Status: entityresolutiontypes.JobStatusFailed},
			},
		}, nil)

	workflow := &EntityResolutionMatchingWorkflow{
		svc:  mockSvc,
		Name: ptr.String("workflow-1"),
	}

	err := workflow.Remove(context.TODO())
	a.ErrorIs(err, conflict)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
}

func Test_Mock_EntityResolutionMatchingWorkflow_RemoveConflictJobListError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_entityresolution.NewMockEntityResolutionAPI(ctrl)

	conflict := &entityresolutiontypes.ConflictException{Message: ptr.String("workflow is running")}
	mockSvc.EXPECT().
		DeleteMatchingWorkflow(gomock.Any(), gomock.Any()).
		Return(nil, conflict)
	mockSvc.EXPECT().
		ListMatchingJobs(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, &entityresolutiontypes.ThrottlingException{Message: ptr.String("slow down")})

	workflow := &EntityResolutionMatchingWorkflow{
		svc:  mockSvc,
		Name: ptr.String("workflow-1"),
	}

	err := workflow.Remove(context.TODO())
	a.ErrorIs(err, conflict)

	var hold liberrors.ErrHoldResource
	a.False(errors.As(err, &hold))
}
