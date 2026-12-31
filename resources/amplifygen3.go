package resources

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/gotidy/ptr"
	"github.com/sirupsen/logrus"

	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"
	amplifygen3types "github.com/aws/aws-sdk-go-v2/service/amplifygen3/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
)

// Shared helpers for the AWS Amplify Gen 3 resources. Amplify Gen 3 is a separate service from Amplify
// Hosting (see AmplifyApp), with its own API and IAM prefix.

// amplifyGen3MaxResults is the largest page size the Amplify Gen 3 List operations accept.
const amplifyGen3MaxResults int32 = 50

// amplifyGen3MaxDeleteAttempts caps how many deletes of one resource a run starts. A delete that Amplify
// accepts but that never completes would otherwise be started again on every retry, keeping the item
// processing so the run never ends, whatever --max-wait-retries is set to.
const amplifyGen3MaxDeleteAttempts = 3

// amplifyGen3MaxWaitChecks caps how many times HandleWait checks on one delete before giving up on it, so a
// delete that hangs is retried, and in the end fails, instead of being waited on forever. Each check is one
// pass of the run, which is at least 5 seconds apart, so this allows at least 15 minutes per delete.
const amplifyGen3MaxWaitChecks = 180

type AmplifyGen3 struct{}

// IsSupportedRegion reports whether Amplify Gen 3 is available in the region. SDK v2 configs don't skip
// regions a service isn't in, and the endpoint doesn't resolve there, so without this every lister would
// fail in every other region.
func (a *AmplifyGen3) IsSupportedRegion(region string) bool {
	// The regions that have an Amplify Gen 3 endpoint (amplifygen3.<region>.api.aws).
	supportedRegions := []string{
		"us-east-1",
		"us-east-2",
		"us-west-2",
		"ap-south-1",
		"ap-northeast-1",
		"ap-southeast-2",
		"eu-west-1",
		"eu-west-2",
		"eu-north-1",
	}

	return slices.Contains(supportedRegions, region)
}

// amplifyGen3Tags returns the tags of an Amplify Gen 3 resource. Tags only feed filters, so a failure is
// logged and the resource is kept rather than failing the whole listing.
func amplifyGen3Tags(ctx context.Context, svc AmplifyGen3API, logger *logrus.Entry, arn *string) map[string]string {
	if arn == nil {
		return nil
	}

	resp, err := svc.ListTagsForResource(ctx, &amplifygen3.ListTagsForResourceInput{
		ResourceArn: arn,
	})
	if err != nil {
		logger.WithError(err).Warnf("unable to fetch tags for amplify gen 3 resource: %s", ptr.ToString(arn))
		return nil
	}

	return resp.Tags
}

func amplifyGen3IsNotFound(err error) bool {
	var notFound *amplifygen3types.ResourceNotFoundException
	return errors.As(err, &notFound)
}

func amplifyGen3IsConflict(err error) bool {
	var conflict *amplifygen3types.ConflictException
	return errors.As(err, &conflict)
}

// amplifyGen3RemoveFailure returns the error of a Remove that failed, or nil for one that succeeded or holds.
func amplifyGen3RemoveFailure(err error) error {
	var hold liberrors.ErrHoldResource
	if errors.As(err, &hold) {
		return nil
	}

	return err
}

// amplifyGen3SettledError is what HandleWait returns once a resource has settled without being deleted.
// libnuke replaces a Failed item's reason with this error, so when the last Remove failed, that error is
// returned with the status, keeping the real cause in the report and reachable with errors.Is and errors.As.
func amplifyGen3SettledError(removeErr error, msg, status string) error {
	if removeErr != nil {
		return fmt.Errorf("%w (status is %s)", removeErr, status)
	}

	return fmt.Errorf("%s, status is %s", msg, status)
}

// amplifyGen3WaitError is what HandleWait returns while a delete is still in progress. checks is the number
// of checks made on this delete, including this one. Past amplifyGen3MaxWaitChecks, a plain error is returned
// instead, so the item fails and the delete is started again, up to amplifyGen3MaxDeleteAttempts times.
func amplifyGen3WaitError(checks int, msg string) error {
	if checks > amplifyGen3MaxWaitChecks {
		return fmt.Errorf("%s after %d checks", msg, amplifyGen3MaxWaitChecks)
	}

	return liberrors.ErrWaitResource(msg)
}
