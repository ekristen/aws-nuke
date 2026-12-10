package resources

import (
	"context"
	"slices"

	"github.com/gotidy/ptr"
	"github.com/sirupsen/logrus"

	"github.com/aws/aws-sdk-go-v2/service/entityresolution"
	entityresolutiontypes "github.com/aws/aws-sdk-go-v2/service/entityresolution/types"
)

// entityResolutionMaxResults is the largest page size the Entity Resolution List operations accept.
const entityResolutionMaxResults int32 = 25

type EntityResolution struct{}

// IsSupportedRegion reports whether Entity Resolution is available in the region. SDK v2 configs
// don't skip regions a service isn't in, and the endpoint doesn't resolve there, so without this
// every lister would fail in every other region.
func (e *EntityResolution) IsSupportedRegion(region string) bool {
	// ref: https://docs.aws.amazon.com/general/latest/gr/entity-resolution.html
	supportedRegions := []string{
		"us-east-1",
		"us-east-2",
		"us-west-2",
		"af-south-1",
		"ap-northeast-1",
		"ap-northeast-2",
		"ap-southeast-1",
		"ap-southeast-2",
		"ca-central-1",
		"eu-central-1",
		"eu-west-1",
		"eu-west-2",
	}

	return slices.Contains(supportedRegions, region)
}

// entityResolutionTags returns the tags of an Entity Resolution resource. Tags only feed filters,
// so a failure is logged and the resource is kept rather than failing the whole listing.
func entityResolutionTags(
	ctx context.Context, svc EntityResolutionAPI, logger *logrus.Entry, arn *string) map[string]string {
	resp, err := svc.ListTagsForResource(ctx, &entityresolution.ListTagsForResourceInput{
		ResourceArn: arn,
	})
	if err != nil {
		logger.WithError(err).Warnf("unable to fetch tags for entity resolution resource: %s", ptr.ToString(arn))
		return nil
	}

	return resp.Tags
}

// entityResolutionJobActive reports whether any of the jobs is still queued or running.
func entityResolutionJobActive(jobs []entityresolutiontypes.JobSummary) bool {
	for _, job := range jobs {
		if job.Status == entityresolutiontypes.JobStatusQueued || job.Status == entityresolutiontypes.JobStatusRunning {
			return true
		}
	}

	return false
}
