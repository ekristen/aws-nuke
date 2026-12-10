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

const EntityResolutionMatchingWorkflowResource = "EntityResolutionMatchingWorkflow"

func init() {
	registry.Register(&registry.Registration{
		Name:     EntityResolutionMatchingWorkflowResource,
		Scope:    nuke.Account,
		Resource: &EntityResolutionMatchingWorkflow{},
		Lister:   &EntityResolutionMatchingWorkflowLister{},
		// ID mapping workflows and ID namespaces can use a matching workflow as their input source.
		DependsOn: []string{
			EntityResolutionIDMappingWorkflowResource,
			EntityResolutionIDNamespaceResource,
		},
		AlternativeResource: "AWS::EntityResolution::MatchingWorkflow",
	})
}

type EntityResolutionMatchingWorkflowLister struct {
	EntityResolution
	svc EntityResolutionAPI
}

func (l *EntityResolutionMatchingWorkflowLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = entityresolution.NewFromConfig(*opts.Config)
	}

	paginator := entityresolution.NewListMatchingWorkflowsPaginator(svc, &entityresolution.ListMatchingWorkflowsInput{
		MaxResults: aws.Int32(entityResolutionMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, item := range resp.WorkflowSummaries {
			resources = append(resources, &EntityResolutionMatchingWorkflow{
				svc:            svc,
				Name:           item.WorkflowName,
				ARN:            item.WorkflowArn,
				ResolutionType: string(item.ResolutionType),
				CreatedAt:      item.CreatedAt,
				UpdatedAt:      item.UpdatedAt,
				Tags:           entityResolutionTags(ctx, svc, opts.Logger, item.WorkflowArn),
			})
		}
	}

	return resources, nil
}

type EntityResolutionMatchingWorkflow struct {
	svc EntityResolutionAPI

	Name           *string           `description:"The name of the matching workflow"`
	ARN            *string           `description:"The ARN of the matching workflow"`
	ResolutionType string            `description:"The method used for matching (RULE_MATCHING, ML_MATCHING or PROVIDER)"`
	CreatedAt      *time.Time        `description:"The time that the matching workflow was created"`
	UpdatedAt      *time.Time        `description:"The time that the matching workflow was last updated"`
	Tags           map[string]string `description:"The tags associated with the matching workflow"`
}

func (r *EntityResolutionMatchingWorkflow) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteMatchingWorkflow(ctx, &entityresolution.DeleteMatchingWorkflowInput{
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
		return liberrors.ErrHoldResource("waiting for matching job to finish")
	}

	return err
}

// hasActiveJob reports whether the workflow has a queued or running job. A failure to list the
// jobs counts as no active job, so the caller falls back to returning its own error.
func (r *EntityResolutionMatchingWorkflow) hasActiveJob(ctx context.Context) bool {
	paginator := entityresolution.NewListMatchingJobsPaginator(r.svc, &entityresolution.ListMatchingJobsInput{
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

func (r *EntityResolutionMatchingWorkflow) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *EntityResolutionMatchingWorkflow) String() string {
	return *r.Name
}
