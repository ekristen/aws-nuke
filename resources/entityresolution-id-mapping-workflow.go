package resources

import (
	"context"
	"errors"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/entityresolution"
	entityresolutiontypes "github.com/aws/aws-sdk-go-v2/service/entityresolution/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const EntityResolutionIDMappingWorkflowResource = "EntityResolutionIDMappingWorkflow"

func init() {
	registry.Register(&registry.Registration{
		Name:                EntityResolutionIDMappingWorkflowResource,
		Scope:               nuke.Account,
		Resource:            &EntityResolutionIDMappingWorkflow{},
		Lister:              &EntityResolutionIDMappingWorkflowLister{},
		AlternativeResource: "AWS::EntityResolution::IdMappingWorkflow",
	})
}

type EntityResolutionIDMappingWorkflowLister struct {
	EntityResolution
	svc EntityResolutionAPI
}

func (l *EntityResolutionIDMappingWorkflowLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = entityresolution.NewFromConfig(*opts.Config)
	}

	paginator := entityresolution.NewListIdMappingWorkflowsPaginator(svc, &entityresolution.ListIdMappingWorkflowsInput{
		MaxResults: aws.Int32(entityResolutionMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, item := range resp.WorkflowSummaries {
			resources = append(resources, &EntityResolutionIDMappingWorkflow{
				svc:       svc,
				Name:      item.WorkflowName,
				ARN:       item.WorkflowArn,
				CreatedAt: item.CreatedAt,
				UpdatedAt: item.UpdatedAt,
				Tags:      entityResolutionTags(ctx, svc, opts.Logger, item.WorkflowArn),
			})
		}
	}

	return resources, nil
}

type EntityResolutionIDMappingWorkflow struct {
	svc EntityResolutionAPI

	Name      *string           `description:"The name of the ID mapping workflow"`
	ARN       *string           `description:"The ARN of the ID mapping workflow"`
	CreatedAt *time.Time        `description:"The time that the ID mapping workflow was created"`
	UpdatedAt *time.Time        `description:"The time that the ID mapping workflow was last updated"`
	Tags      map[string]string `description:"The tags associated with the ID mapping workflow"`
}

func (r *EntityResolutionIDMappingWorkflow) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteIdMappingWorkflow(ctx, &entityresolution.DeleteIdMappingWorkflowInput{
		WorkflowName: r.Name,
	})
	if err == nil {
		return nil
	}

	var notFound *entityresolutiontypes.ResourceNotFoundException
	if errors.As(err, &notFound) {
		return nil
	}

	// Jobs can't be canceled, and a queued or running one blocks the delete until it ends on
	// its own, so it is safe to hold. Any other conflict is returned as is to be retried.
	var conflict *entityresolutiontypes.ConflictException
	if errors.As(err, &conflict) && r.hasActiveJob(ctx) {
		return liberrors.ErrHoldResource("waiting for ID mapping job to finish")
	}

	return err
}

// hasActiveJob reports whether the workflow has a queued or running job. A failure to list the
// jobs counts as no active job, so the caller falls back to returning its own error.
func (r *EntityResolutionIDMappingWorkflow) hasActiveJob(ctx context.Context) bool {
	paginator := entityresolution.NewListIdMappingJobsPaginator(r.svc, &entityresolution.ListIdMappingJobsInput{
		WorkflowName: r.Name,
		MaxResults:   aws.Int32(entityResolutionMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return false
		}

		if entityResolutionJobActive(resp.Jobs) {
			return true
		}
	}

	return false
}

func (r *EntityResolutionIDMappingWorkflow) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *EntityResolutionIDMappingWorkflow) String() string {
	return *r.Name
}
