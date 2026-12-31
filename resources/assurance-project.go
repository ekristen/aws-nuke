package resources

import (
	"context"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/assurance"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AssuranceProjectResource = "AssuranceProject"

func init() {
	registry.Register(&registry.Registration{
		Name:     AssuranceProjectResource,
		Scope:    nuke.Account,
		Resource: &AssuranceProject{},
		Lister:   &AssuranceProjectLister{},
	})
}

type AssuranceProjectLister struct {
	Assurance
	svc AssuranceAPI
}

func (l *AssuranceProjectLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = assurance.NewFromConfig(*opts.Config)
	}

	environments, err := assuranceEnvironments(ctx, svc)
	if err != nil {
		return nil, err
	}

	for _, env := range environments {
		paginator := assurance.NewListProjectsPaginator(svc, &assurance.ListProjectsInput{
			EnvironmentArn: env.EnvironmentArn,
			MaxResults:     aws.Int32(assuranceMaxResults),
		})

		for paginator.HasMorePages() {
			resp, err := paginator.NextPage(ctx)
			if assuranceIsNotFound(err) {
				// The environment was deleted after it was listed, which removes its projects too.
				break
			}
			if err != nil {
				return nil, err
			}

			for _, item := range resp.Projects {
				resources = append(resources, &AssuranceProject{
					svc:             svc,
					Name:            item.Project,
					EnvironmentARN:  env.EnvironmentArn,
					EnvironmentName: env.EnvironmentName,
				})
			}
		}
	}

	return resources, nil
}

// AssuranceProject is a project in an environment. Project names are only unique within an environment, so the
// environment ARN is part of the key.
type AssuranceProject struct {
	svc AssuranceAPI

	Name            *string `description:"The name of the project" libnuke:"uniqueKey"`
	EnvironmentARN  *string `description:"The ARN of the environment the project belongs to" libnuke:"uniqueKey"`
	EnvironmentName *string `description:"The name of the environment the project belongs to"`

	deletion assuranceDeletion
}

// Remove deletes the project, together with its framework enablements, assessments, evidence and tasks. A
// project or environment that is already gone counts as removed.
func (r *AssuranceProject) Remove(ctx context.Context) error {
	return r.deletion.remove("project", func() error {
		_, err := r.svc.DeleteProject(ctx, &assurance.DeleteProjectInput{
			EnvironmentArn: r.EnvironmentARN,
			Project:        r.Name,
		})
		return err
	})
}

// HandleWait waits until the project is gone, up to assuranceMaxWaitPolls checks per delete. Whether the delete
// completes before DeleteProject returns isn't documented, so the project is looked up until it is not found. The
// lookup comes first even if the last Remove failed or was refused by the delete cap, so a project that is gone by
// then still ends finished. While it exists, the error of the last Remove is returned.
func (r *AssuranceProject) HandleWait(ctx context.Context) error {
	_, err := r.svc.GetProject(ctx, &assurance.GetProjectInput{
		EnvironmentArn: r.EnvironmentARN,
		Project:        r.Name,
	})
	if assuranceIsNotFound(err) {
		return nil
	}

	if waitErr := r.deletion.wait("project"); waitErr != nil {
		return waitErr
	}
	if err != nil {
		return err
	}

	return liberrors.ErrWaitResource("waiting for project to be deleted")
}

func (r *AssuranceProject) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AssuranceProject) String() string {
	return ptr.ToString(r.Name)
}
