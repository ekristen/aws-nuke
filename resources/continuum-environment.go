package resources

import (
	"context"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/continuum"
	continuumtypes "github.com/aws/aws-sdk-go-v2/service/continuum/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const ContinuumEnvironmentResource = "ContinuumEnvironment"

func init() {
	registry.Register(&registry.Registration{
		Name:     ContinuumEnvironmentResource,
		Scope:    nuke.Account,
		Resource: &ContinuumEnvironment{},
		Lister:   &ContinuumEnvironmentLister{},
		// Deleting an environment also deletes its pentests, but stopping their runs first is cleaner.
		DependsOn: []string{
			ContinuumPentestResource,
		},
	})
}

type ContinuumEnvironmentLister struct {
	Continuum
	svc ContinuumAPI
}

func (l *ContinuumEnvironmentLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = continuum.NewFromConfig(*opts.Config)
	}

	paginator := continuum.NewListEnvironmentsPaginator(svc, &continuum.ListEnvironmentsInput{
		MaxResults: aws.Int32(continuumMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, item := range resp.Items {
			resources = append(resources, &ContinuumEnvironment{
				svc:       svc,
				ID:        item.EnvironmentId,
				ARN:       item.EnvironmentArn,
				Name:      item.Name,
				Status:    item.Status,
				CreatedAt: item.CreatedAt,
			})
		}
	}

	return resources, nil
}

// ContinuumEnvironment is an AWS Continuum environment. Its status is always ACTIVE, even while it is being
// deleted, so HandleWait waits until it is gone.
//
// It has no Tags property. Continuum's ListTagsForResource rejects environment ARNs with a BadRequestException
// ("Invalid input resource arn"), so the lister skips the lookup instead of logging a warning for every
// environment.
type ContinuumEnvironment struct {
	svc ContinuumAPI

	ID        *string                          `description:"The ID of the environment" libnuke:"uniqueKey"`
	ARN       *string                          `description:"The ARN of the environment"`
	Name      *string                          `description:"The name of the environment"`
	Status    continuumtypes.EnvironmentStatus `description:"The status of the environment"`
	CreatedAt *time.Time                       `description:"The time that the environment was created"`

	deletion continuumDeletion
}

func (r *ContinuumEnvironment) Remove(ctx context.Context) error {
	err := r.remove(ctx)
	r.deletion.removeErr = err

	return err
}

func (r *ContinuumEnvironment) remove(ctx context.Context) error {
	if err := r.deletion.exhausted("environment"); err != nil {
		return err
	}

	_, err := r.svc.DeleteEnvironment(ctx, &continuum.DeleteEnvironmentInput{
		EnvironmentId: r.ID,
	})
	if err == nil {
		r.deletion.accepted()
		return nil
	}
	if continuumIsNotFound(err) {
		return nil
	}

	// Any other error, including a conflict, is returned as is and the delete is retried on the next pass.
	return err
}

// HandleWait waits until the environment is gone, up to continuumMaxWaitChecks checks for each delete. If the
// last Remove failed, that error is returned.
func (r *ContinuumEnvironment) HandleWait(ctx context.Context) error {
	resp, err := r.svc.GetEnvironment(ctx, &continuum.GetEnvironmentInput{
		EnvironmentId: r.ID,
	})
	if continuumIsNotFound(err) {
		return nil
	}
	if err != nil {
		return err
	}

	return r.deletion.wait("environment", string(resp.Status))
}

func (r *ContinuumEnvironment) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *ContinuumEnvironment) String() string {
	return continuumDisplayName(r.Name, r.ID)
}
