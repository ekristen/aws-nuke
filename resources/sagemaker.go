package resources

import (
	"context"
	"errors"
	"fmt"

	"github.com/gotidy/ptr"
	"github.com/sirupsen/logrus"

	"github.com/aws/aws-sdk-go-v2/service/sagemaker"
	sagemakertypes "github.com/aws/aws-sdk-go-v2/service/sagemaker/types"
	"github.com/aws/smithy-go"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
)

// Shared helpers for the SageMaker resources built on AWS SDK v2.

// sageMakerMaxResults is the largest page size the SageMaker List operations used here accept.
const sageMakerMaxResults int32 = 100

// sageMakerMlflowMaxDeleteAttempts caps how many deletes of one MLflow resource a run starts. A delete that
// SageMaker accepts but that keeps ending in DeleteFailed would otherwise be started again on every retry,
// keeping the item processing so the run never ends, whatever --max-wait-retries is set to.
const sageMakerMlflowMaxDeleteAttempts = 3

const (
	// sageMakerValidationException is how SageMaker rejects a delete while the resource is in a state
	// that can't be deleted. It isn't a modeled error, so it is matched by code.
	sageMakerValidationException = "ValidationException"
	// sageMakerUnknownOperationException is what SageMaker returns for an operation the region doesn't offer.
	sageMakerUnknownOperationException = "UnknownOperationException"
)

// sageMakerTags returns the tags of a SageMaker resource. A resource has at most 50 tags, which is one
// ListTags page. A failed lookup is logged and the resource is kept without tags rather than failing the
// whole listing, so tag filters can't match it in that run.
func sageMakerTags(ctx context.Context, svc SageMakerAPI, logger *logrus.Entry, arn *string) map[string]string {
	resp, err := svc.ListTags(ctx, &sagemaker.ListTagsInput{
		ResourceArn: arn,
	})
	if err != nil {
		logger.WithError(err).Warnf("unable to fetch tags for sagemaker resource: %s", ptr.ToString(arn))
		return nil
	}

	tags := make(map[string]string, len(resp.Tags))
	for _, tag := range resp.Tags {
		tags[ptr.ToString(tag.Key)] = ptr.ToString(tag.Value)
	}

	return tags
}

func sageMakerIsNotFound(err error) bool {
	var notFound *sagemakertypes.ResourceNotFound
	return errors.As(err, &notFound)
}

func sageMakerHasErrorCode(err error, code string) bool {
	var apiErr smithy.APIError
	return errors.As(err, &apiErr) && apiErr.ErrorCode() == code
}

// sageMakerRemoveFailure returns the error of a Remove that failed, or nil for one that succeeded or holds.
func sageMakerRemoveFailure(err error) error {
	var hold liberrors.ErrHoldResource
	if errors.As(err, &hold) {
		return nil
	}

	return err
}

// sageMakerSettledError is what HandleWait returns once an MLflow resource has settled without being deleted.
// libnuke replaces a Failed item's reason with this error, so when the last Remove failed, that error is
// returned with the status, keeping the real cause in the report and reachable with errors.Is and errors.As.
func sageMakerSettledError(removeErr error, msg, status string) error {
	if removeErr != nil {
		return fmt.Errorf("%w (status is %s)", removeErr, status)
	}

	return fmt.Errorf("%s, status is %s", msg, status)
}

// sageMakerListError turns SageMaker's answer for an operation the region doesn't offer into a skip, so
// the region is passed over quietly instead of being reported as a failed listing.
func sageMakerListError(err error, region string) error {
	if sageMakerHasErrorCode(err, sageMakerUnknownOperationException) {
		return liberrors.ErrSkipRequest(fmt.Sprintf("operation is not supported in region %s", region))
	}

	return err
}
