package resources

import (
	"testing"

	"github.com/stretchr/testify/assert"

	entityresolutiontypes "github.com/aws/aws-sdk-go-v2/service/entityresolution/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

// entityResolutionUnsupportedOpts are lister options for a region Entity Resolution isn't in.
var entityResolutionUnsupportedOpts = &nuke.ListerOpts{
	Region: &nuke.Region{
		Name: "us-west-1",
	},
	AccountID: testListerOpts.AccountID,
	Logger:    testListerOpts.Logger,
}

func Test_Mock_EntityResolution_IsSupportedRegion(t *testing.T) {
	er := &EntityResolution{}

	// Every region the service is in must be listed, or resources there would be skipped silently.
	supported := []string{
		"us-east-1", "us-east-2", "us-west-2",
		"af-south-1",
		"ap-northeast-1", "ap-northeast-2", "ap-southeast-1", "ap-southeast-2",
		"ca-central-1",
		"eu-central-1", "eu-west-1", "eu-west-2",
	}
	for _, region := range supported {
		assert.True(t, er.IsSupportedRegion(region), region)
	}

	unsupported := []string{"us-west-1", "eu-north-1", "eu-west-3", "ap-south-1", "us-gov-west-1", "cn-north-1", ""}
	for _, region := range unsupported {
		assert.False(t, er.IsSupportedRegion(region), region)
	}
}

func Test_Mock_EntityResolution_JobActive(t *testing.T) {
	cases := []struct {
		name     string
		statuses []entityresolutiontypes.JobStatus
		active   bool
	}{
		{name: "none", statuses: nil, active: false},
		{name: "queued", statuses: []entityresolutiontypes.JobStatus{entityresolutiontypes.JobStatusQueued}, active: true},
		{name: "running", statuses: []entityresolutiontypes.JobStatus{entityresolutiontypes.JobStatusRunning}, active: true},
		{
			name: "finished",
			statuses: []entityresolutiontypes.JobStatus{
				entityresolutiontypes.JobStatusSucceeded,
				entityresolutiontypes.JobStatusFailed,
			},
			active: false,
		},
		{
			name: "mixed",
			statuses: []entityresolutiontypes.JobStatus{
				entityresolutiontypes.JobStatusSucceeded,
				entityresolutiontypes.JobStatusRunning,
			},
			active: true,
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			jobs := make([]entityresolutiontypes.JobSummary, 0, len(c.statuses))
			for _, status := range c.statuses {
				jobs = append(jobs, entityresolutiontypes.JobSummary{Status: status})
			}

			assert.Equal(t, c.active, entityResolutionJobActive(jobs))
		})
	}
}
