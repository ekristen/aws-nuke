package resources

import (
	"context"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/service/assurance"
	assurancetypes "github.com/aws/aws-sdk-go-v2/service/assurance/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AssuranceEnvironmentResource = "AssuranceEnvironment"

func init() {
	registry.Register(&registry.Registration{
		Name:     AssuranceEnvironmentResource,
		Scope:    nuke.Account,
		Resource: &AssuranceEnvironment{},
		Lister:   &AssuranceEnvironmentLister{},
		// An environment can't be deleted while it has projects. Connections and invitations are removed first
		// so the cross-account and third-party access they grant ends before the environment does.
		DependsOn: []string{
			AssuranceProjectResource,
			AssuranceEnvironmentConnectionResource,
			AssuranceInvitationResource,
		},
		AlternativeResource: "AWS::Assurance::Environment",
	})
}

type AssuranceEnvironmentLister struct {
	Assurance
	svc AssuranceAPI
}

func (l *AssuranceEnvironmentLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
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

	for _, item := range environments {
		resources = append(resources, &AssuranceEnvironment{
			svc:    svc,
			Name:   item.EnvironmentName,
			ID:     item.EnvironmentId,
			ARN:    item.EnvironmentArn,
			Status: item.Status,
			Tags:   assuranceTags(ctx, svc, opts.Logger, item.EnvironmentArn),
		})
	}

	return resources, nil
}

type AssuranceEnvironment struct {
	svc AssuranceAPI

	Name   *string                          `description:"The name of the environment"`
	ID     *string                          `description:"The ID of the environment"`
	ARN    *string                          `description:"The ARN of the environment" libnuke:"uniqueKey"`
	Status assurancetypes.EnvironmentStatus `description:"The lifecycle status of the environment"`
	Tags   map[string]string                `description:"The tags associated with the environment"`

	deletion assuranceDeletion
}

// Remove deletes the environment. While the environment still has projects the delete fails with a conflict,
// which is returned as is so the item fails and is retried once the projects are gone. It is never held, since
// the projects may be ones the user chose to keep.
func (r *AssuranceEnvironment) Remove(ctx context.Context) error {
	return r.deletion.remove("environment", func() error {
		_, err := r.svc.DeleteEnvironment(ctx, &assurance.DeleteEnvironmentInput{
			EnvironmentArn: r.ARN,
		})
		return err
	})
}

// HandleWait waits until the environment is gone. An accepted delete returns at once and a background job
// removes the environment's data. There is no deleting status, so the environment is looked up until it is not
// found, up to assuranceMaxWaitPolls times per delete. The lookup comes first even if the last Remove failed or
// was refused by the delete cap, so an environment that is gone by then still ends finished. While it exists, the
// error of the last Remove is returned.
func (r *AssuranceEnvironment) HandleWait(ctx context.Context) error {
	_, err := r.svc.GetEnvironment(ctx, &assurance.GetEnvironmentInput{
		Lookup: &assurancetypes.EnvironmentLookupMemberEnvironmentArn{
			Value: ptr.ToString(r.ARN),
		},
	})
	if assuranceIsNotFound(err) {
		return nil
	}

	if waitErr := r.deletion.wait("environment"); waitErr != nil {
		return waitErr
	}
	if err != nil {
		return err
	}

	return liberrors.ErrWaitResource("waiting for environment to be deleted")
}

func (r *AssuranceEnvironment) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AssuranceEnvironment) String() string {
	return ptr.ToString(r.Name)
}
