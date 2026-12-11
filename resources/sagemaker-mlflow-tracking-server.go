package resources

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/sagemaker"
	sagemakertypes "github.com/aws/aws-sdk-go-v2/service/sagemaker/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const SageMakerMlflowTrackingServerResource = "SageMakerMlflowTrackingServer"

func init() {
	registry.Register(&registry.Registration{
		Name:                SageMakerMlflowTrackingServerResource,
		Scope:               nuke.Account,
		Resource:            &SageMakerMlflowTrackingServer{},
		Lister:              &SageMakerMlflowTrackingServerLister{},
		AlternativeResource: "AWS::SageMaker::MlflowTrackingServer",
	})
}

type SageMakerMlflowTrackingServerLister struct {
	svc SageMakerAPI
}

func (l *SageMakerMlflowTrackingServerLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	svc := l.svc
	if svc == nil {
		svc = sagemaker.NewFromConfig(*opts.Config)
	}

	paginator := sagemaker.NewListMlflowTrackingServersPaginator(svc, &sagemaker.ListMlflowTrackingServersInput{
		MaxResults: aws.Int32(sageMakerMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, sageMakerListError(err, opts.Region.Name)
		}

		for _, item := range resp.TrackingServerSummaries {
			resources = append(resources, &SageMakerMlflowTrackingServer{
				svc:              svc,
				Name:             item.TrackingServerName,
				ARN:              item.TrackingServerArn,
				Status:           item.TrackingServerStatus,
				IsActive:         item.IsActive,
				MlflowVersion:    item.MlflowVersion,
				CreationTime:     item.CreationTime,
				LastModifiedTime: item.LastModifiedTime,
				Tags:             sageMakerTags(ctx, svc, opts.Logger, item.TrackingServerArn),
			})
		}
	}

	return resources, nil
}

type SageMakerMlflowTrackingServer struct {
	svc SageMakerAPI

	Name             *string                               `description:"The name of the tracking server"`
	ARN              *string                               `description:"The ARN of the tracking server"`
	Status           sagemakertypes.TrackingServerStatus   `description:"The status of the tracking server"`
	IsActive         sagemakertypes.IsTrackingServerActive `description:"Whether the tracking server is active (Active or Inactive)"`
	MlflowVersion    *string                               `description:"The MLflow version of the tracking server"`
	CreationTime     *time.Time                            `description:"The time that the tracking server was created"`
	LastModifiedTime *time.Time                            `description:"The time that the tracking server was last modified"`
	Tags             map[string]string                     `description:"The tags associated with the tracking server"`

	// deleteAttempts counts the deletes SageMaker accepted in this run.
	deleteAttempts int
	// removeErr is the error of the last Remove, unless it succeeded or holds. HandleWait reports it.
	removeErr error
}

func (r *SageMakerMlflowTrackingServer) Filter() error {
	if r.Status == sagemakertypes.TrackingServerStatusDeleting {
		return errors.New("already being deleted")
	}

	return nil
}

func (r *SageMakerMlflowTrackingServer) Remove(ctx context.Context) error {
	err := r.remove(ctx)
	r.removeErr = sageMakerRemoveFailure(err)

	return err
}

func (r *SageMakerMlflowTrackingServer) remove(ctx context.Context) error {
	if r.deleteAttempts >= sageMakerMlflowMaxDeleteAttempts {
		return fmt.Errorf("tracking server deletion did not complete after %d attempts", r.deleteAttempts)
	}

	_, err := r.svc.DeleteMlflowTrackingServer(ctx, &sagemaker.DeleteMlflowTrackingServerInput{
		TrackingServerName: r.Name,
	})
	if err == nil {
		r.deleteAttempts++
		return nil
	}
	if sageMakerIsNotFound(err) {
		return nil
	}

	// A server that is changing state or under maintenance rejects the delete. Any other error is
	// returned as is.
	if !sageMakerHasErrorCode(err, sageMakerValidationException) {
		return err
	}

	server, describeErr := r.describe(ctx)
	switch {
	case sageMakerIsNotFound(describeErr):
		return nil
	case describeErr != nil:
		return err
	case server.TrackingServerStatus == sagemakertypes.TrackingServerStatusDeleting:
		return nil
	case sageMakerMlflowTrackingServerBusy(server):
		// The transition or maintenance ends on its own, so it is safe to hold.
		return liberrors.ErrHoldResource(fmt.Sprintf(
			"waiting for tracking server to settle, status is %s, maintenance status is %s",
			server.TrackingServerStatus, server.TrackingServerMaintenanceStatus))
	}

	return err
}

// HandleWait waits while the server is still changing state or under maintenance. Once it has settled in
// any status other than gone, the delete didn't complete, so an error is returned for the delete to be
// retried, up to sageMakerMlflowMaxDeleteAttempts times. If the last Remove failed, that error is returned.
func (r *SageMakerMlflowTrackingServer) HandleWait(ctx context.Context) error {
	server, err := r.describe(ctx)
	if sageMakerIsNotFound(err) {
		return nil
	}
	if err != nil {
		return err
	}

	status := server.TrackingServerStatus
	switch {
	case status == sagemakertypes.TrackingServerStatusDeleting, sageMakerMlflowTrackingServerBusy(server):
		return liberrors.ErrWaitResource(fmt.Sprintf("tracking server status is %s, maintenance status is %s",
			status, server.TrackingServerMaintenanceStatus))
	case status == sagemakertypes.TrackingServerStatusDeleteFailed:
		return sageMakerSettledError(r.removeErr, "tracking server deletion failed", string(status))
	}

	return sageMakerSettledError(r.removeErr, "tracking server is not being deleted", string(status))
}

func (r *SageMakerMlflowTrackingServer) describe(ctx context.Context) (*sagemaker.DescribeMlflowTrackingServerOutput, error) {
	return r.svc.DescribeMlflowTrackingServer(ctx, &sagemaker.DescribeMlflowTrackingServerInput{
		TrackingServerName: r.Name,
	})
}

func (r *SageMakerMlflowTrackingServer) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *SageMakerMlflowTrackingServer) String() string {
	return *r.Name
}

// sageMakerMlflowTrackingServerBusy reports whether the server is in a transition other than a delete, or under
// maintenance. SageMaker rejects a delete during both, and both end on their own.
func sageMakerMlflowTrackingServerBusy(server *sagemaker.DescribeMlflowTrackingServerOutput) bool {
	if server.TrackingServerMaintenanceStatus == sagemakertypes.TrackingServerMaintenanceStatusMaintenanceInProgress {
		return true
	}

	switch server.TrackingServerStatus {
	case sagemakertypes.TrackingServerStatusCreating,
		sagemakertypes.TrackingServerStatusUpdating,
		sagemakertypes.TrackingServerStatusStarting,
		sagemakertypes.TrackingServerStatusStopping,
		sagemakertypes.TrackingServerStatusMaintenanceInProgress:
		return true
	default:
		return false
	}
}
