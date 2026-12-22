package resources

import (
	"context"
	"time"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/service/continuum"
	continuumtypes "github.com/aws/aws-sdk-go-v2/service/continuum/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const ContinuumCollectorResource = "ContinuumCollector"

func init() {
	registry.Register(&registry.Registration{
		Name:     ContinuumCollectorResource,
		Scope:    nuke.Account,
		Resource: &ContinuumCollector{},
		Lister:   &ContinuumCollectorLister{},
		// Environments can be associated with the collector to use its inventory.
		DependsOn: []string{
			ContinuumEnvironmentResource,
		},
	})
}

type ContinuumCollectorLister struct {
	Continuum
	svc ContinuumAPI
}

// List lists the account's collector. An account has at most one per region, so ListCollectors has no
// pagination. It omits a collector that is still being created, which is left for the next run.
func (l *ContinuumCollectorLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = continuum.NewFromConfig(*opts.Config)
	}

	resp, err := svc.ListCollectors(ctx, &continuum.ListCollectorsInput{})
	if err != nil {
		return nil, err
	}

	for _, item := range resp.Items {
		resources = append(resources, &ContinuumCollector{
			svc:       svc,
			ID:        item.CollectorId,
			ARN:       item.CollectorArn,
			Type:      item.Type,
			Status:    item.Status,
			CreatedAt: item.CreatedAt,
		})
	}

	return resources, nil
}

// ContinuumCollector is an AWS Continuum collector. Deleting it is asynchronous: it is PENDING_DELETION until
// the service has removed its schedule, AWS Config service-linked recorder, S3 bucket and KMS key.
//
// It has no Tags property. Continuum's ListTagsForResource rejects collector ARNs with a BadRequestException
// ("Invalid input resource arn"), so the lister skips the lookup instead of logging a warning for every
// collector.
type ContinuumCollector struct {
	svc ContinuumAPI

	ID        *string                        `description:"The ID of the collector" libnuke:"uniqueKey"`
	ARN       *string                        `description:"The ARN of the collector"`
	Type      continuumtypes.CollectorType   `description:"The type of the collector"`
	Status    continuumtypes.CollectorStatus `description:"The status of the collector (ACTIVE or PENDING_DELETION)"`
	CreatedAt *time.Time                     `description:"The time that the collector was created"`

	deletion continuumDeletion
}

func (r *ContinuumCollector) Remove(ctx context.Context) error {
	err := r.remove(ctx)
	r.deletion.removeErr = err

	return err
}

func (r *ContinuumCollector) remove(ctx context.Context) error {
	if err := r.deletion.exhausted("collector"); err != nil {
		return err
	}

	_, err := r.svc.DeleteCollector(ctx, &continuum.DeleteCollectorInput{
		CollectorId: r.ID,
	})
	switch {
	case err == nil:
		r.deletion.accepted()
		return nil
	case continuumIsNotFound(err):
		return nil
	case !continuumIsConflict(err):
		return err
	}

	// A conflict can mean that the collector is already being deleted, which counts as an accepted delete. Any
	// other conflict is returned as is and the delete is retried on the next pass.
	collector, getErr := r.get(ctx)
	switch {
	case continuumIsNotFound(getErr):
		return nil
	case getErr != nil:
		return err
	case collector.Status == continuumtypes.CollectorStatusPendingDeletion:
		r.deletion.accepted()
		return nil
	}

	return err
}

// HandleWait waits until the collector is gone, up to continuumMaxWaitChecks checks for each delete. If the
// last Remove failed, that error is returned.
func (r *ContinuumCollector) HandleWait(ctx context.Context) error {
	collector, err := r.get(ctx)
	if continuumIsNotFound(err) {
		return nil
	}
	if err != nil {
		return err
	}

	return r.deletion.wait("collector", string(collector.Status))
}

func (r *ContinuumCollector) get(ctx context.Context) (*continuum.GetCollectorOutput, error) {
	return r.svc.GetCollector(ctx, &continuum.GetCollectorInput{
		CollectorId: r.ID,
	})
}

func (r *ContinuumCollector) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *ContinuumCollector) String() string {
	return ptr.ToString(r.ID)
}
