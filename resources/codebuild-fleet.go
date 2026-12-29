package resources

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/codebuild"
	codebuildtypes "github.com/aws/aws-sdk-go-v2/service/codebuild/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const CodeBuildFleetResource = "CodeBuildFleet"

func init() {
	registry.Register(&registry.Registration{
		Name:                CodeBuildFleetResource,
		Scope:               nuke.Account,
		Resource:            &CodeBuildFleet{},
		Lister:              &CodeBuildFleetLister{},
		AlternativeResource: "AWS::CodeBuild::Fleet",
	})
}

type CodeBuildFleetLister struct {
	svc CodeBuildAPI
}

func (l *CodeBuildFleetLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	svc := l.svc
	if svc == nil {
		opts := o.(*nuke.ListerOpts)
		svc = codebuild.NewFromConfig(*opts.Config)
	}

	var resources []resource.Resource
	paginator := codebuild.NewListFleetsPaginator(svc, &codebuild.ListFleetsInput{})
	for paginator.HasMorePages() {
		page, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for names := range slices.Chunk(page.Fleets, 100) {
			resp, err := svc.BatchGetFleets(ctx, &codebuild.BatchGetFleetsInput{Names: names})
			if err != nil {
				return nil, err
			}

			for i := range resp.Fleets {
				fleet := &resp.Fleets[i]
				r := &CodeBuildFleet{
					svc:             svc,
					ARN:             fleet.Arn,
					Name:            fleet.Name,
					EnvironmentType: fleet.EnvironmentType,
					ComputeType:     fleet.ComputeType,
					BaseCapacity:    fleet.BaseCapacity,
					Created:         fleet.Created,
					LastModified:    fleet.LastModified,
					Tags:            fleet.Tags,
				}
				if fleet.Status != nil {
					r.Status = fleet.Status.StatusCode
				}
				resources = append(resources, r)
			}
		}
	}

	return resources, nil
}

type CodeBuildFleet struct {
	svc CodeBuildAPI

	ARN             *string                        `description:"The ARN of the compute fleet"`
	Name            *string                        `description:"The name of the compute fleet"`
	Status          codebuildtypes.FleetStatusCode `description:"The current status of the compute fleet"`
	EnvironmentType codebuildtypes.EnvironmentType `description:"The build environment type"`
	ComputeType     codebuildtypes.ComputeType     `description:"The compute type used for builds"`
	BaseCapacity    *int32                         `description:"The initial number of machines allocated to the fleet"`
	Created         *time.Time                     `description:"The time the fleet was created"`
	LastModified    *time.Time                     `description:"The time the fleet was last modified"`
	Tags            []codebuildtypes.Tag           `description:"The tags associated with the compute fleet"`
}

func (r *CodeBuildFleet) Filter() error {
	switch r.Status {
	case codebuildtypes.FleetStatusCodeDeleting, codebuildtypes.FleetStatusCodePendingDeletion:
		return errors.New("already being deleted")
	}

	return nil
}

func (r *CodeBuildFleet) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteFleet(ctx, &codebuild.DeleteFleetInput{Arn: r.ARN})
	return err
}

func (r *CodeBuildFleet) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *CodeBuildFleet) String() string {
	if r.Name != nil {
		return *r.Name
	}
	return aws.ToString(r.ARN)
}
