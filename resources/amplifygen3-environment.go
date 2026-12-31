package resources

import (
	"context"
	"fmt"
	"time"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"
	amplifygen3types "github.com/aws/aws-sdk-go-v2/service/amplifygen3/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AmplifyGen3EnvironmentResource = "AmplifyGen3Environment"

func init() {
	registry.Register(&registry.Registration{
		Name:     AmplifyGen3EnvironmentResource,
		Scope:    nuke.Account,
		Resource: &AmplifyGen3Environment{},
		Lister:   &AmplifyGen3EnvironmentLister{},
		// A custom domain is mapped to an environment.
		DependsOn: []string{
			AmplifyGen3DomainAssociationResource,
		},
		// AWS::AmplifyGen3::Environment isn't set as the alternative: its list handler needs an app name,
		// which Cloud Control listing doesn't pass.
	})
}

type AmplifyGen3EnvironmentLister struct {
	AmplifyGen3
	svc AmplifyGen3API
}

func (l *AmplifyGen3EnvironmentLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = amplifygen3.NewFromConfig(*opts.Config)
	}

	apps := amplifygen3.NewListAppsPaginator(svc, &amplifygen3.ListAppsInput{
		MaxResults: aws.Int32(amplifyGen3MaxResults),
	})

	for apps.HasMorePages() {
		resp, err := apps.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, app := range resp.Apps {
			environments, err := l.listEnvironments(ctx, svc, opts, app.AppName)
			if err != nil {
				return nil, err
			}

			resources = append(resources, environments...)
		}
	}

	return resources, nil
}

// listEnvironments lists the environments of one app. An app that was deleted after it was listed has no
// environments left, so it is skipped rather than failing the whole listing.
func (l *AmplifyGen3EnvironmentLister) listEnvironments(
	ctx context.Context, svc AmplifyGen3API, opts *nuke.ListerOpts, appName *string) ([]resource.Resource, error) {
	resources := make([]resource.Resource, 0)

	paginator := amplifygen3.NewListEnvironmentsPaginator(svc, &amplifygen3.ListEnvironmentsInput{
		AppName:    appName,
		MaxResults: aws.Int32(amplifyGen3MaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if amplifyGen3IsNotFound(err) {
			return []resource.Resource{}, nil
		}
		if err != nil {
			return nil, err
		}

		for i := range resp.Environments {
			item := &resp.Environments[i]

			environment := &AmplifyGen3Environment{
				svc:       svc,
				AppName:   appName,
				Name:      item.EnvironmentName,
				ARN:       item.EnvironmentArn,
				Type:      item.Type,
				CreatedAt: item.CreatedAt,
				UpdatedAt: item.UpdatedAt,
			}

			// Only custom environments are deleted, so the others don't need their tags.
			if environment.Filter() == nil {
				environment.Tags = amplifyGen3Tags(ctx, svc, opts.Logger, item.EnvironmentArn)
			}

			resources = append(resources, environment)
		}
	}

	return resources, nil
}

// AmplifyGen3Environment is an environment of an Amplify Gen 3 app. Only custom environments can be deleted.
// The production and preview environments are deleted with their app.
type AmplifyGen3Environment struct {
	svc AmplifyGen3API

	AppName   *string                          `description:"The name of the app that the environment belongs to"`
	Name      *string                          `description:"The name of the environment"`
	ARN       *string                          `description:"The ARN of the environment"`
	Type      amplifygen3types.EnvironmentType `description:"The type of the environment (PRODUCTION, PREVIEW or CUSTOM)"`
	CreatedAt *time.Time                       `description:"The time that the environment was created"`
	UpdatedAt *time.Time                       `description:"The time that the environment was last updated"`
	Tags      map[string]string                `description:"The tags associated with the environment"`

	// deleteAttempts counts the deletes Amplify accepted in this run. It is never reset.
	deleteAttempts int
	// waitChecks counts the HandleWait checks since the last accepted delete.
	waitChecks int
	// removeErr is the error of the last Remove, unless it succeeded. HandleWait reports it.
	removeErr error
}

// Filter keeps every environment that isn't a custom one. The production and preview environments can't be
// deleted on their own, and any type a newer SDK might add is left alone until it is known to be deletable.
func (r *AmplifyGen3Environment) Filter() error {
	if r.Type != amplifygen3types.EnvironmentTypeCustom {
		return fmt.Errorf("cannot delete a %s environment, it is deleted with its app", r.Type)
	}

	return nil
}

func (r *AmplifyGen3Environment) Remove(ctx context.Context) error {
	err := r.remove(ctx)
	r.removeErr = amplifyGen3RemoveFailure(err)

	return err
}

func (r *AmplifyGen3Environment) remove(ctx context.Context) error {
	if r.deleteAttempts >= amplifyGen3MaxDeleteAttempts {
		return fmt.Errorf("environment deletion did not complete after %d attempts", r.deleteAttempts)
	}

	_, err := r.svc.DeleteEnvironment(ctx, &amplifygen3.DeleteEnvironmentInput{
		AppName:         r.AppName,
		EnvironmentName: r.Name,
	})
	if err == nil {
		r.deleteAttempts++
		r.waitChecks = 0
		return nil
	}

	// Not found also covers an environment that was deleted with its app.
	if amplifyGen3IsNotFound(err) {
		return nil
	}

	// Any other error, including a conflict, is returned as is to be retried.
	return err
}

// HandleWait waits until the environment is gone. The environment has no status, so it checks GetEnvironment
// until the environment is not found, up to amplifyGen3MaxWaitChecks times per delete. If the last Remove
// failed, nothing is being deleted, so that error is returned.
func (r *AmplifyGen3Environment) HandleWait(ctx context.Context) error {
	_, err := r.svc.GetEnvironment(ctx, &amplifygen3.GetEnvironmentInput{
		AppName:         r.AppName,
		EnvironmentName: r.Name,
	})
	if amplifyGen3IsNotFound(err) {
		return nil
	}
	if err != nil {
		return err
	}

	if r.removeErr != nil {
		return r.removeErr
	}

	r.waitChecks++

	return amplifyGen3WaitError(r.waitChecks, "environment still exists")
}

func (r *AmplifyGen3Environment) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AmplifyGen3Environment) String() string {
	return fmt.Sprintf("%s -> %s", ptr.ToString(r.AppName), ptr.ToString(r.Name))
}
