package resources

import (
	"context"
	"errors"
	"fmt"
	"slices"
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

const SageMakerMlflowAppResource = "SageMakerMlflowApp"

func init() {
	registry.Register(&registry.Registration{
		Name:                SageMakerMlflowAppResource,
		Scope:               nuke.Account,
		Resource:            &SageMakerMlflowApp{},
		Lister:              &SageMakerMlflowAppLister{},
		AlternativeResource: "AWS::SageMaker::MlflowApp",
	})
}

type SageMakerMlflowAppLister struct {
	svc SageMakerAPI
}

func (l *SageMakerMlflowAppLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = sagemaker.NewFromConfig(*opts.Config)
	}

	paginator := sagemaker.NewListMlflowAppsPaginator(svc, &sagemaker.ListMlflowAppsInput{
		MaxResults: aws.Int32(sageMakerMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, sageMakerListError(err, opts.Region.Name)
		}

		for _, item := range resp.Summaries {
			resources = append(resources, &SageMakerMlflowApp{
				svc:              svc,
				Name:             item.Name,
				ARN:              item.Arn,
				Status:           item.Status,
				MlflowVersion:    item.MlflowVersion,
				CreationTime:     item.CreationTime,
				LastModifiedTime: item.LastModifiedTime,
				Tags:             sageMakerTags(ctx, svc, opts.Logger, item.Arn),
			})
		}
	}

	return resources, nil
}

// IsSupportedRegion reports whether MLflow Apps are available in the region. The SageMaker endpoint also
// exists in regions that don't offer them, so those are skipped here without an API call.
func (l *SageMakerMlflowAppLister) IsSupportedRegion(region string) bool {
	// ref: https://docs.aws.amazon.com/sagemaker/latest/dg/mlflow.html#mlflow-regions
	supportedRegions := []string{
		"us-east-1",
		"us-east-2",
		"us-west-1",
		"us-west-2",
		"ap-south-1",
		"ap-northeast-1",
		"ap-northeast-2",
		"ap-southeast-1",
		"ap-southeast-2",
		"ca-central-1",
		"eu-central-1",
		"eu-west-1",
		"eu-west-2",
		"eu-west-3",
		"eu-north-1",
		"sa-east-1",
	}

	return slices.Contains(supportedRegions, region)
}

// SageMakerMlflowApp is an MLflow App. The name isn't part of the ARN and a deleted app stays listed, so the
// ARN identifies the app.
type SageMakerMlflowApp struct {
	svc SageMakerAPI

	Name             *string                        `description:"The name of the MLflow App"`
	ARN              *string                        `description:"The ARN of the MLflow App" libnuke:"uniqueKey"`
	Status           sagemakertypes.MlflowAppStatus `description:"The status of the MLflow App"`
	MlflowVersion    *string                        `description:"The MLflow version of the MLflow App"`
	CreationTime     *time.Time                     `description:"The time that the MLflow App was created"`
	LastModifiedTime *time.Time                     `description:"The time that the MLflow App was last modified"`
	Tags             map[string]string              `description:"The tags associated with the MLflow App"`

	// deleteAttempts counts the deletes SageMaker accepted in this run.
	deleteAttempts int
	// removeErr is the error of the last Remove, unless it succeeded or holds. HandleWait reports it.
	removeErr error
}

func (r *SageMakerMlflowApp) Filter() error {
	switch r.Status {
	case sagemakertypes.MlflowAppStatusDeleted:
		return errors.New("already deleted")
	case sagemakertypes.MlflowAppStatusDeleting:
		return errors.New("already being deleted")
	default:
		return nil
	}
}

func (r *SageMakerMlflowApp) Remove(ctx context.Context) error {
	err := r.remove(ctx)
	r.removeErr = sageMakerRemoveFailure(err)

	return err
}

func (r *SageMakerMlflowApp) remove(ctx context.Context) error {
	if r.deleteAttempts >= sageMakerMlflowMaxDeleteAttempts {
		return fmt.Errorf("MLflow App deletion did not complete after %d attempts", r.deleteAttempts)
	}

	_, err := r.svc.DeleteMlflowApp(ctx, &sagemaker.DeleteMlflowAppInput{
		Arn: r.ARN,
	})
	if err == nil {
		r.deleteAttempts++
		return nil
	}
	if sageMakerIsNotFound(err) {
		return nil
	}

	// An app that is changing state, under maintenance, or already deleted rejects the delete. Any other
	// error is returned as is.
	if !sageMakerHasErrorCode(err, sageMakerValidationException) {
		return err
	}

	app, describeErr := r.describe(ctx)
	switch {
	case sageMakerIsNotFound(describeErr):
		return nil
	case describeErr != nil:
		return err
	case app.Status == sagemakertypes.MlflowAppStatusDeleting, app.Status == sagemakertypes.MlflowAppStatusDeleted:
		return nil
	case sageMakerMlflowAppBusy(app):
		// The transition or maintenance ends on its own, so it is safe to hold.
		return liberrors.ErrHoldResource(fmt.Sprintf(
			"waiting for MLflow App to settle, status is %s, maintenance status is %s",
			app.Status, app.MaintenanceStatus))
	}

	return err
}

// HandleWait waits while the app is still changing state or under maintenance. Once it has settled in any
// status other than deleted, the delete didn't complete, so an error is returned for the delete to be
// retried, up to sageMakerMlflowMaxDeleteAttempts times. If the last Remove failed, that error is returned.
func (r *SageMakerMlflowApp) HandleWait(ctx context.Context) error {
	app, err := r.describe(ctx)
	if sageMakerIsNotFound(err) {
		return nil
	}
	if err != nil {
		return err
	}

	switch {
	case app.Status == sagemakertypes.MlflowAppStatusDeleted:
		return nil
	case app.Status == sagemakertypes.MlflowAppStatusDeleting, sageMakerMlflowAppBusy(app):
		return liberrors.ErrWaitResource(fmt.Sprintf("MLflow App status is %s, maintenance status is %s",
			app.Status, app.MaintenanceStatus))
	case app.Status == sagemakertypes.MlflowAppStatusDeleteFailed:
		return sageMakerSettledError(r.removeErr, "MLflow App deletion failed", string(app.Status))
	}

	return sageMakerSettledError(r.removeErr, "MLflow App is not being deleted", string(app.Status))
}

func (r *SageMakerMlflowApp) describe(ctx context.Context) (*sagemaker.DescribeMlflowAppOutput, error) {
	return r.svc.DescribeMlflowApp(ctx, &sagemaker.DescribeMlflowAppInput{
		Arn: r.ARN,
	})
}

func (r *SageMakerMlflowApp) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *SageMakerMlflowApp) String() string {
	return *r.Name
}

// sageMakerMlflowAppBusy reports whether the app is in a transition other than a delete, or under
// maintenance. SageMaker rejects a delete during both, and both end on their own. Maintenance doesn't
// change Status, so it is read from MaintenanceStatus.
func sageMakerMlflowAppBusy(app *sagemaker.DescribeMlflowAppOutput) bool {
	if app.MaintenanceStatus == sagemakertypes.MaintenanceStatusMaintenanceInProgress {
		return true
	}

	return app.Status == sagemakertypes.MlflowAppStatusCreating || app.Status == sagemakertypes.MlflowAppStatusUpdating
}
