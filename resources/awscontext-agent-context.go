package resources

import (
	"context"
	"fmt"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awscontext "github.com/aws/aws-sdk-go-v2/service/context"
	awscontexttypes "github.com/aws/aws-sdk-go-v2/service/context/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AWSContextAgentContextResource = "AWSContextAgentContext"

func init() {
	registry.Register(&registry.Registration{
		Name:     AWSContextAgentContextResource,
		Scope:    nuke.Account,
		Resource: &AWSContextAgentContext{},
		Lister:   &AWSContextAgentContextLister{},
	})
}

type AWSContextAgentContextLister struct {
	AWSContext
	svc AWSContextAPI
}

func (l *AWSContextAgentContextLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = awscontext.NewFromConfig(*opts.Config)
	}

	paginator := awscontext.NewListAgentContextsPaginator(svc, &awscontext.ListAgentContextsInput{
		MaxResults: aws.Int32(awsContextMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range resp.Items {
			item := &resp.Items[i]
			resources = append(resources, &AWSContextAgentContext{
				svc:         svc,
				ID:          item.Id,
				ARN:         item.Arn,
				Name:        item.Name,
				Description: item.Description,
				Status:      item.Status,
				CreatedAt:   item.CreatedAt,
				UpdatedAt:   item.UpdatedAt,
				Tags:        awsContextTags(ctx, svc, opts.Logger, item.Arn),
			})
		}
	}

	return resources, nil
}

// AWSContextAgentContext is an agent context. Its name defaults to "default", so the ID identifies it.
type AWSContextAgentContext struct {
	svc AWSContextAPI

	ID          *string                            `description:"The ID of the agent context" libnuke:"uniqueKey"`
	ARN         *string                            `description:"The ARN of the agent context"`
	Name        *string                            `description:"The name of the agent context"`
	Description *string                            `description:"The description of the agent context"`
	Status      awscontexttypes.AgentContextStatus `description:"The status of the agent context when it was listed"`
	CreatedAt   *time.Time                         `description:"The time that the agent context was created"`
	UpdatedAt   *time.Time                         `description:"The time that the agent context was last updated"`
	Tags        map[string]string                  `description:"The tags associated with the agent context"`

	// deleteAttempts counts the deletes started in this run.
	deleteAttempts int
	// waitChecks counts the HandleWait checks since the last delete was started.
	waitChecks int
	// listedChecks counts the HandleWait checks since the last delete was started in which AWS Context no
	// longer returned the agent context. Unlike waitChecks, checks while it was DELETING don't use them up,
	// so one that finishes deleting after the last attempt's wait ran out still finishes.
	listedChecks int
	// removeErr is the error of the last Remove, unless it succeeded. HandleWait reports it.
	removeErr error
}

func (r *AWSContextAgentContext) Remove(ctx context.Context) error {
	err := r.remove(ctx)
	r.removeErr = awsContextRemoveFailure(err)

	return err
}

func (r *AWSContextAgentContext) remove(ctx context.Context) error {
	if r.deleteAttempts >= awsContextMaxDeleteAttempts {
		return fmt.Errorf("agent context deletion did not complete after %d attempts", r.deleteAttempts)
	}

	_, err := r.svc.DeleteAgentContext(ctx, &awscontext.DeleteAgentContextInput{
		AgentContextId: r.ID,
	})

	// AWS Context answers ResourceNotFoundException both for an agent context that is gone and for one that
	// is already being deleted, so either way there is a delete to wait for. Any other error, including a
	// conflict while the agent context is changing state, is returned as is to be retried.
	if err == nil || awsContextIsNotFound(err) {
		r.deleteAttempts++
		r.waitChecks = 0
		r.listedChecks = 0
		return nil
	}

	return err
}

// HandleWait waits while the agent context is being deleted, created or updated, for at most
// awsContextMaxWaitChecks checks after each delete. Once it has settled in any other status, the delete
// didn't complete, so an error is returned for the delete to be retried, up to awsContextMaxDeleteAttempts
// times. If the last Remove failed, that error is returned. Once AWS Context no longer returns the agent
// context, nil is returned, even after the last attempt, so libnuke lists the agent contexts again and
// finishes the item when it is gone.
func (r *AWSContextAgentContext) HandleWait(ctx context.Context) error {
	r.waitChecks++

	agentContext, err := r.svc.GetAgentContext(ctx, &awscontext.GetAgentContextInput{
		AgentContextId: r.ID,
	})
	if awsContextIsNotFound(err) {
		r.listedChecks++
		return awsContextListedError(r.listedChecks, r.removeErr, "agent context")
	}
	if err != nil {
		return err
	}

	status := agentContext.Status
	switch status {
	case awscontexttypes.AgentContextStatusDeleting,
		awscontexttypes.AgentContextStatusCreating,
		awscontexttypes.AgentContextStatusUpdating:
		if r.waitChecks > awsContextMaxWaitChecks {
			return awsContextSettledError(r.removeErr,
				fmt.Sprintf("agent context is still changing after %d checks", awsContextMaxWaitChecks), string(status))
		}

		return liberrors.ErrWaitResource(fmt.Sprintf("agent context status is %s", status))
	default:
		return awsContextSettledError(r.removeErr, "agent context is not being deleted", string(status))
	}
}

func (r *AWSContextAgentContext) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AWSContextAgentContext) String() string {
	return awsContextString(r.Name, r.ID)
}
